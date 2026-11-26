//! Whether Windows Firewall lets a phone reach the phone server (phone.rs), and the one rule that makes it.
//!
//! A phone on the home Wi-Fi reaches the PC only if Windows Firewall allows it in. The installer adds a rule for
//! home ("Private") networks (`app/installer/hooks.nsh`), but it can be declined, a dev build runs from another
//! path, and many home networks are marked Public by Windows, where that rule does nothing. So the PC window asks
//! [`Watch`] what is true now and says so in plain words, and its button runs [`allow`] to make the rule.
//!
//! The reading ([`read_facts`]) is Windows' own firewall API, which needs no admin; the verdict ([`verdict`]) is
//! pure, so every case is tested. Adding a rule needs admin: [`allow`] starts Cab Deck again with admin rights
//! (Windows asks once, as setup does to copy the plugin), and that copy runs `netsh.exe` directly ([`run_elevated`]:
//! no shell, so nothing in the path is expanded). It first deletes the block rules Windows makes for a program when
//! its "allow access?" box is dismissed, which beat any allow rule.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::thread::JoinHandle;
use std::time::Duration;

use windows::Win32::Foundation::{CloseHandle, ERROR_CANCELLED, WAIT_TIMEOUT};
use windows::Win32::NetworkManagement::WindowsFirewall::{
    INetFwPolicy2, INetFwRule, NET_FW_ACTION_ALLOW, NET_FW_ACTION_BLOCK, NET_FW_PROFILE_TYPE2, NET_FW_RULE_DIR_IN,
    NetFwPolicy2,
};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx};
use windows::Win32::System::Ole::IEnumVARIANT;
use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows::Win32::System::Threading::GetExitCodeProcess;
use windows::Win32::System::Threading::WaitForSingleObject;
use windows::Win32::System::Variant::{VARIANT, VT_DISPATCH};
use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
use windows::core::{HRESULT, HSTRING, Interface, PCWSTR, w};

/// The rule's name: what the installer (`hooks.nsh`) and the button make, and look for.
pub const RULE_NAME: &str = "Cab Deck phone (home network)";
/// The argument Cab Deck is started again with, as administrator, to make the rule ([`run_elevated`]).
pub const ALLOW_ARGUMENT: &str = "--allow-phone-firewall";
/// The ports the phone server may listen on ([`crate::phone::DEFAULT_PORT`] and the few after it).
pub const PORTS: &str = "8765-8769";

/// How often the watch looks again.
const EVERY: Duration = Duration::from_secs(10);
/// How long the button waits for Windows' prompt and the commands behind it.
const ALLOW_WAIT_MS: u32 = 60_000;
/// Windows' profile bits (`NET_FW_PROFILE2_*`): domain, private networks, public networks.
const DOMAIN: i32 = 1;
const PRIVATE: i32 = 2;
const PUBLIC: i32 = 4;

/// What Windows Firewall does to a phone reaching Cab Deck, as the PC window shows it (`Status::phone.firewall`).
#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Firewall {
    /// Phones can get in (or the firewall is off).
    Open,
    /// No rule lets Cab Deck in: the button makes one.
    NoRule,
    /// Windows made a block rule for this program: the button removes it and makes the rule.
    Blocked,
    /// The network is marked Public, where the rule doesn't apply: the player changes that in Windows.
    PublicNetwork,
    /// Not known (not read yet, or Windows' answer didn't come): the window says nothing.
    #[default]
    Unknown,
}

impl Firewall {
    fn to_u8(self) -> u8 {
        match self {
            Self::Open => 0,
            Self::NoRule => 1,
            Self::Blocked => 2,
            Self::PublicNetwork => 3,
            Self::Unknown => 4,
        }
    }

    fn from_u8(value: u8) -> Self {
        match value {
            0 => Self::Open,
            1 => Self::NoRule,
            2 => Self::Blocked,
            3 => Self::PublicNetwork,
            _ => Self::Unknown,
        }
    }
}

/// What was read from Windows, for [`verdict`].
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Facts {
    /// The firewall is on for at least one of the networks connected now.
    pub enabled_on_current: bool,
    /// One of the networks connected now is Domain.
    pub current_domain: bool,
    /// One of the networks connected now is Private.
    pub current_private: bool,
    /// One of the networks connected now is Public (a virtual adapter's "unidentified network" is Public too, and
    /// which network the phone's Wi-Fi is can't be told from here: [`verdict`]).
    pub current_public: bool,
    /// Every rule named [`RULE_NAME`] (an install and the button may each have made one).
    pub our_rules: Vec<Rule>,
    /// An enabled inbound block rule for this program, on a network connected now.
    pub block_for_program: bool,
}

/// The parts of a firewall rule that matter here.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Rule {
    pub enabled: bool,
    /// The profiles it applies on (`DOMAIN`, `PRIVATE`, `PUBLIC` bits).
    pub profiles: i32,
    /// The program path it names (empty: any program).
    pub program: String,
    /// Its local ports as Windows writes them (`8765-8769`, `8765,8766`, `*`).
    pub ports: String,
}

impl Facts {
    /// The profiles of the networks connected now, as Windows' bits.
    fn current_profiles(&self) -> i32 {
        [(self.current_domain, DOMAIN), (self.current_private, PRIVATE), (self.current_public, PUBLIC)]
            .iter()
            .filter(|(on, _)| *on)
            .fold(0, |bits, (_, bit)| bits | bit)
    }
}

/// Whether a phone can reach the server on `port`, and if not, why. In this order: a firewall that is off lets
/// everything in; a block rule beats an allow rule; then one of our rules has to be on, for this program and port,
/// and apply on a network connected now (a Private rule does nothing on a domain-only network).
///
/// A Public network among those connected is the player's to change, whether or not there is a Private one beside it,
/// unless a rule covers Public too: a PC on Public Wi-Fi often has a Private virtual adapter (and the reverse, a
/// Private Wi-Fi with a Public "unidentified" Hyper-V one), and which of them the phone comes in on isn't read here,
/// so the cautious answer is the one that says what to check.
pub fn verdict(facts: &Facts, exe: &Path, port: u16) -> Firewall {
    if !facts.enabled_on_current {
        return Firewall::Open;
    }
    if facts.block_for_program {
        return Firewall::Blocked;
    }
    let current = facts.current_profiles();
    let working = || {
        facts.our_rules.iter().filter(|rule| {
            rule.enabled && (rule.program.is_empty() || same_path(&rule.program, exe)) && ports_cover(&rule.ports, port)
        })
    };
    if facts.current_public {
        return if working().any(|rule| rule.profiles & PUBLIC != 0) {
            Firewall::Open
        } else {
            Firewall::PublicNetwork
        };
    }
    if working().any(|rule| rule.profiles & current != 0) { Firewall::Open } else { Firewall::NoRule }
}

/// Windows paths are case-insensitive.
fn same_path(rule_program: &str, exe: &Path) -> bool {
    rule_program.trim().eq_ignore_ascii_case(&exe.to_string_lossy())
}

/// Whether a rule's port list (`8765-8769`, `8765,8766`, `*`) has `port`. Anything not understood covers nothing.
fn ports_cover(list: &str, port: u16) -> bool {
    list.split(',').map(str::trim).any(|part| {
        if part == "*" {
            return true;
        }
        match part.split_once('-') {
            Some((from, to)) => match (from.trim().parse::<u16>(), to.trim().parse::<u16>()) {
                (Ok(from), Ok(to)) => (from..=to).contains(&port),
                _ => false,
            },
            None => part.parse::<u16>() == Ok(port),
        }
    })
}

/// The two `netsh` calls the button makes with admin rights, as argument lists (never a command line a shell
/// would expand `%VARIABLES%` in): first delete every inbound rule for this program (Windows' own block rules among
/// them), then add ours, for home networks and the local subnet only.
pub fn netsh_arguments(exe: &Path) -> [Vec<String>; 2] {
    let exe = exe.display();
    let words = |words: &[&str]| words.iter().map(|word| (*word).to_owned()).collect::<Vec<_>>();
    let mut delete = words(&["advfirewall", "firewall", "delete", "rule", "name=all", "dir=in"]);
    delete.push(format!("program={exe}"));
    let mut add = words(&["advfirewall", "firewall", "add", "rule"]);
    add.push(format!("name={RULE_NAME}"));
    add.extend(words(&["dir=in", "action=allow", "protocol=TCP"]));
    add.push(format!("localport={PORTS}"));
    add.extend(words(&["profile=private", "remoteip=localsubnet"]));
    add.push(format!("program={exe}"));
    add.push("enable=yes".to_owned());
    [delete, add]
}

/// What Cab Deck does when started as administrator with [`ALLOW_ARGUMENT`] (`args` as the process got them): makes
/// the rule for the exe it is, and returns the exit code to end with; `None` for any other start. It takes no path
/// from the command line: the exe is its own.
pub fn run_elevated(args: &[String]) -> Option<i32> {
    if args.get(1).map(String::as_str) != Some(ALLOW_ARGUMENT) || args.len() != 2 {
        return None;
    }
    let Ok(exe) = std::env::current_exe() else { return Some(2) };
    Some(match run_netsh(&exe) {
        Ok(()) => 0,
        Err(error) => {
            crate::log!("[firewall] couldn't make the rule: {error}");
            1
        }
    })
}

/// Runs the two `netsh` calls ([`netsh_arguments`]): the delete's own answer doesn't matter (it fails when there is
/// nothing to delete), the add's does.
fn run_netsh(exe: &Path) -> io::Result<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut buffer = [0u16; 260];
    // SAFETY: the buffer is ours and the call writes at most its length.
    let length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
    if length == 0 || length > buffer.len() {
        return Err(io::Error::other("Windows' folder not found"));
    }
    let netsh = PathBuf::from(String::from_utf16_lossy(&buffer[..length])).join("netsh.exe");
    let [delete, add] = netsh_arguments(exe);
    let _ = std::process::Command::new(&netsh).args(&delete).creation_flags(CREATE_NO_WINDOW).status();
    let status = std::process::Command::new(&netsh).args(&add).creation_flags(CREATE_NO_WINDOW).status()?;
    if status.success() { Ok(()) } else { Err(io::Error::other(format!("netsh said {status}"))) }
}

/// Reads what [`verdict`] needs from Windows Firewall (COM must be started on the calling thread).
fn read_facts(exe: &Path) -> windows::core::Result<Facts> {
    // SAFETY: plain COM calls on interfaces this function owns; every string is a BSTR that lives past its call,
    // and the enumerator's VARIANTs are read only while they live.
    unsafe {
        let policy: INetFwPolicy2 = CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER)?;
        let current = policy.CurrentProfileTypes()?;
        let mut facts = Facts {
            current_domain: current & DOMAIN != 0,
            current_private: current & PRIVATE != 0,
            current_public: current & PUBLIC != 0,
            ..Facts::default()
        };
        for bit in [DOMAIN, PRIVATE, PUBLIC] {
            if current & bit != 0 && policy.get_FirewallEnabled(NET_FW_PROFILE_TYPE2(bit))?.as_bool() {
                facts.enabled_on_current = true;
            }
        }
        let rules = policy.Rules()?;
        let all: IEnumVARIANT = rules._NewEnum()?.cast()?;
        loop {
            let mut item = [VARIANT::default()];
            let mut got = 0;
            if all.Next(&mut item, &mut got).is_err() || got == 0 {
                break;
            }
            let inner = &item[0].Anonymous.Anonymous;
            if inner.vt != VT_DISPATCH {
                continue;
            }
            let Some(dispatch) = inner.Anonymous.pdispVal.as_ref() else { continue };
            let Ok(rule) = dispatch.cast::<INetFwRule>() else { continue };
            if blocks_program(&rule, exe, current).unwrap_or(false) {
                facts.block_for_program = true;
            }
            // Every rule of our name, not only the first (`Rules::Item` gives one).
            if rule.Name().is_ok_and(|name| name.to_string() == RULE_NAME)
                && let Some(ours) = our_rule(&rule)
            {
                facts.our_rules.push(ours);
            }
        }
        Ok(facts)
    }
}

/// The parts of one of our rules that [`verdict`] looks at.
///
/// # Safety
/// `rule` is a live firewall rule (COM).
unsafe fn our_rule(rule: &INetFwRule) -> Option<Rule> {
    // SAFETY: the caller's; the calls only read the rule.
    unsafe {
        // Only an inbound allow is the rule we make: a block of the same name is not one.
        if rule.Direction().ok()? != NET_FW_RULE_DIR_IN || rule.Action().ok()? != NET_FW_ACTION_ALLOW {
            return None;
        }
        Some(Rule {
            enabled: rule.Enabled().ok()?.as_bool(),
            profiles: rule.Profiles().ok()?,
            program: rule.ApplicationName().map(|name| name.to_string()).unwrap_or_default(),
            ports: rule.LocalPorts().map(|ports| ports.to_string()).unwrap_or_default(),
        })
    }
}

/// Whether `rule` is an enabled inbound block for `exe` on a network connected now.
///
/// # Safety
/// `rule` is a live firewall rule (COM).
unsafe fn blocks_program(rule: &INetFwRule, exe: &Path, current: i32) -> windows::core::Result<bool> {
    // SAFETY: the caller's; the calls only read the rule.
    unsafe {
        Ok(rule.Direction()? == NET_FW_RULE_DIR_IN
            && rule.Action()? == NET_FW_ACTION_BLOCK
            && rule.Enabled()?.as_bool()
            && rule.Profiles()? & current != 0
            && same_path(&rule.ApplicationName()?.to_string(), exe))
    }
}

/// Looks at the firewall every few seconds on a thread of its own, for the PC window's status.
pub struct Watch {
    latest: Arc<AtomicU8>,
    /// Dropping it ends the thread.
    _stop: Sender<()>,
    _thread: Option<JoinHandle<()>>,
}

impl Watch {
    /// Starts watching for `exe` listening on `port`. A COM error reads as [`Firewall::Unknown`].
    pub fn start(exe: PathBuf, port: u16) -> Self {
        let latest = Arc::new(AtomicU8::new(Firewall::Unknown.to_u8()));
        let (stop, stopped) = mpsc::channel::<()>();
        let shared = latest.clone();
        let thread = std::thread::Builder::new()
            .name("haulnav-firewall".into())
            .spawn(move || {
                // SAFETY: once per thread, before any COM call on it; the thread ends with the run.
                let started = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
                loop {
                    let now = match started.then(|| read_facts(&exe)) {
                        Some(Ok(facts)) => verdict(&facts, &exe, port),
                        _ => Firewall::Unknown,
                    };
                    shared.store(now.to_u8(), Ordering::Relaxed);
                    // Nothing is ever sent: a timeout is the next look, the sender dropping is the end.
                    if !matches!(stopped.recv_timeout(EVERY), Err(RecvTimeoutError::Timeout)) {
                        break;
                    }
                }
            })
            .ok();
        Self { latest, _stop: stop, _thread: thread }
    }

    /// The latest verdict.
    pub fn get(&self) -> Firewall {
        Firewall::from_u8(self.latest.load(Ordering::Relaxed))
    }
}

/// Makes the rule, with Windows' one admin prompt: this exe started again as administrator ([`run_elevated`]), waited
/// for. `Ok(false)`: the player said no to the prompt. Blocks up to a minute, so call it off the UI thread.
pub fn allow() -> io::Result<bool> {
    let exe = HSTRING::from(std::env::current_exe()?.as_os_str());
    let parameters = HSTRING::from(ALLOW_ARGUMENT);
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(exe.as_ptr()),
        lpParameters: PCWSTR(parameters.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    // SAFETY: `info` is filled in and its strings (`exe`, `parameters`) are null-terminated and outlive the call;
    // with SEE_MASK_NOCLOSEPROCESS the process handle it returns is ours, closed below.
    let started = unsafe { ShellExecuteExW(&mut info) };
    if let Err(error) = started {
        if error.code() == HRESULT::from_win32(ERROR_CANCELLED.0) {
            return Ok(false);
        }
        return Err(io::Error::other(error));
    }
    if !info.hProcess.is_invalid() {
        // SAFETY: the handle ShellExecuteExW gave us, waited on, read and closed once.
        let (waited, code) = unsafe {
            let waited = WaitForSingleObject(info.hProcess, ALLOW_WAIT_MS);
            let mut code = 0u32;
            let read = waited != WAIT_TIMEOUT && GetExitCodeProcess(info.hProcess, &mut code).is_ok();
            let _ = CloseHandle(info.hProcess);
            (waited, read.then_some(code))
        };
        if waited == WAIT_TIMEOUT {
            return Err(io::Error::new(io::ErrorKind::TimedOut, "Windows didn't finish the firewall change"));
        }
        // A rule that wasn't made is no success (the PC window would say it was done and show nothing changed).
        if code != Some(0) {
            return Err(io::Error::other(format!("making the firewall rule failed (exit code {code:?})")));
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXE: &str = r"C:\Users\p\AppData\Local\Cab Deck\haulnav.exe";

    fn rule() -> Rule {
        Rule { enabled: true, profiles: PRIVATE, program: EXE.into(), ports: PORTS.into() }
    }

    fn facts() -> Facts {
        Facts { enabled_on_current: true, current_private: true, our_rules: vec![rule()], ..Facts::default() }
    }

    fn check(facts: &Facts) -> Firewall {
        verdict(facts, Path::new(EXE), 8765)
    }

    #[test]
    fn a_good_rule_on_a_private_network_is_open() {
        assert_eq!(check(&facts()), Firewall::Open);
    }

    #[test]
    fn a_firewall_that_is_off_wins_over_everything() {
        let off = Facts {
            enabled_on_current: false,
            block_for_program: true,
            current_public: true,
            our_rules: Vec::new(),
            ..facts()
        };
        assert_eq!(check(&off), Firewall::Open);
    }

    #[test]
    fn a_block_rule_beats_our_rule() {
        assert_eq!(check(&Facts { block_for_program: true, ..facts() }), Firewall::Blocked);
    }

    #[test]
    fn public_without_private_is_the_networks_problem() {
        let public = Facts { current_private: false, current_public: true, ..facts() };
        assert_eq!(check(&public), Firewall::PublicNetwork);
        // Even with no rule: the rule is the second problem.
        assert_eq!(check(&Facts { our_rules: Vec::new(), ..public }), Firewall::PublicNetwork);
    }

    #[test]
    fn private_and_public_together_is_the_cautious_answer_unless_a_rule_covers_public() {
        // Which of the two the phone comes in on isn't read: a private-only rule can't be counted on.
        let mixed = Facts { current_public: true, ..facts() };
        assert_eq!(check(&mixed), Firewall::PublicNetwork);
        let everywhere = Rule { profiles: PRIVATE | PUBLIC, ..rule() };
        assert_eq!(check(&Facts { our_rules: vec![everywhere], ..mixed }), Firewall::Open);
    }

    #[test]
    fn a_rule_must_apply_on_a_network_connected_now() {
        // A domain-only network gets nothing from a private-only rule.
        let domain = Facts { current_private: false, current_domain: true, ..facts() };
        assert_eq!(check(&domain), Firewall::NoRule);
        let both = Rule { profiles: DOMAIN | PRIVATE, ..rule() };
        assert_eq!(check(&Facts { our_rules: vec![both], ..domain }), Firewall::Open);
        // And a rule for domain networks only does nothing on a private one.
        let only_domain = Rule { profiles: DOMAIN, ..rule() };
        assert_eq!(check(&Facts { our_rules: vec![only_domain], ..facts() }), Firewall::NoRule);
    }

    #[test]
    fn any_of_our_rules_may_be_the_one_that_works() {
        let wrong = Rule { program: r"C:\other\haulnav.exe".into(), ..rule() };
        let off = Rule { enabled: false, ..rule() };
        let all = |rules: Vec<Rule>| check(&Facts { our_rules: rules, ..facts() });
        assert_eq!(all(vec![wrong.clone(), off.clone(), rule()]), Firewall::Open);
        assert_eq!(all(vec![rule(), wrong.clone()]), Firewall::Open);
        assert_eq!(all(vec![wrong, off]), Firewall::NoRule);
    }

    #[test]
    fn a_missing_off_or_wrong_rule_is_no_rule() {
        assert_eq!(check(&Facts { our_rules: Vec::new(), ..facts() }), Firewall::NoRule);
        let with = |rule: Rule| Facts { our_rules: vec![rule], ..facts() };
        assert_eq!(check(&with(Rule { enabled: false, ..rule() })), Firewall::NoRule);
        assert_eq!(check(&with(Rule { profiles: PUBLIC, ..rule() })), Firewall::NoRule);
        assert_eq!(check(&with(Rule { program: r"C:\other\haulnav.exe".into(), ..rule() })), Firewall::NoRule);
        assert_eq!(check(&with(Rule { ports: "9000-9001".into(), ..rule() })), Firewall::NoRule);
    }

    #[test]
    fn the_program_is_compared_without_case() {
        let upper = Facts { our_rules: vec![Rule { program: EXE.to_uppercase(), ..rule() }], ..facts() };
        assert_eq!(check(&upper), Firewall::Open);
    }

    #[test]
    fn ports_are_read_as_windows_writes_them() {
        assert!(ports_cover("8765-8769", 8765));
        assert!(ports_cover("8765-8769", 8769));
        assert!(!ports_cover("8765-8769", 8770));
        assert!(ports_cover("8000, 8765", 8765));
        assert!(ports_cover("*", 1));
        assert!(!ports_cover("", 8765));
        assert!(!ports_cover("rubbish", 8765));
        assert!(!ports_cover("8765-", 8765));
        assert!(!ports_cover("9-x", 8765));
    }

    #[test]
    fn the_button_deletes_blocks_then_adds_a_home_only_rule() {
        let [delete, add] = netsh_arguments(Path::new(EXE));
        assert_eq!(delete[..6], ["advfirewall", "firewall", "delete", "rule", "name=all", "dir=in"]);
        assert_eq!(delete[6], format!("program={EXE}"));
        assert_eq!(add[..4], ["advfirewall", "firewall", "add", "rule"]);
        for part in [
            format!("program={EXE}"),
            format!("name={RULE_NAME}"),
            "profile=private".to_owned(),
            "remoteip=localsubnet".to_owned(),
            "localport=8765-8769".to_owned(),
            "action=allow".to_owned(),
        ] {
            assert!(add.contains(&part), "{part}");
        }
    }

    #[test]
    fn a_path_is_one_argument_and_no_shell_sees_it() {
        // A path with %VARIABLES%, spaces and `&` stays one word of the list: nothing runs it through cmd.exe.
        let odd = Path::new(r"C:\Users\a & b\%TEMP%\haulnav.exe");
        let [delete, add] = netsh_arguments(odd);
        assert_eq!(delete.last().unwrap(), r"program=C:\Users\a & b\%TEMP%\haulnav.exe");
        assert!(add.contains(&r"program=C:\Users\a & b\%TEMP%\haulnav.exe".to_owned()));
        assert!(!delete.iter().chain(&add).any(|word| word == "cmd.exe" || word == "/c" || word == "&"));
    }

    #[test]
    fn only_the_exact_flag_starts_the_elevated_run() {
        let args = |rest: &[&str]| {
            std::iter::once("haulnav.exe").chain(rest.iter().copied()).map(String::from).collect::<Vec<_>>()
        };
        assert_eq!(run_elevated(&args(&[])), None);
        assert_eq!(run_elevated(&args(&["--other"])), None);
        assert_eq!(run_elevated(&args(&[ALLOW_ARGUMENT, r"C:\somewhere\else.exe"])), None);
    }

    #[test]
    fn the_installer_makes_the_same_rule() {
        let hooks = include_str!("../../../app/installer/hooks.nsh");
        assert!(hooks.contains(RULE_NAME));
        assert!(hooks.contains(PORTS));
        assert!(hooks.contains("profile=private"));
        assert!(hooks.contains("remoteip=localsubnet"));
    }

    /// Reads this PC's real firewall: proves the COM calls work (`cargo test -- --ignored firewall`).
    #[test]
    #[ignore = "reads the real Windows Firewall"]
    fn reads_this_pcs_firewall() {
        // SAFETY: once on this test's own thread, before the COM calls.
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().unwrap();
        let facts = read_facts(Path::new(EXE)).expect("firewall read");
        eprintln!("{facts:?} -> {:?}", check(&facts));
    }

    #[test]
    fn verdicts_survive_the_atomic() {
        for each in [Firewall::Open, Firewall::NoRule, Firewall::Blocked, Firewall::PublicNetwork, Firewall::Unknown] {
            assert_eq!(Firewall::from_u8(each.to_u8()), each);
        }
    }
}
