//! Whether Windows Firewall lets a phone reach the phone server (phone.rs), and the rules that make it.
//!
//! A phone on the home Wi-Fi reaches the PC only if Windows Firewall allows it in. The installer adds a rule for
//! home ("Private") networks (`app/installer/hooks.nsh`), but it can be declined, a dev build runs from another
//! path, and many home networks are marked Public by Windows, where that rule does nothing. A phone away from home
//! comes in over Tailscale, whose adapter Windows usually puts in the Public profile, so a second rule
//! ([`TAILSCALE_RULE_NAME`]) allows Tailscale's addresses (100.64.0.0/10) on any profile. So the PC window asks
//! [`Watch`] what is true now and says so in plain words, and its button runs [`allow`] to make both rules.
//!
//! The reading ([`read_facts`]) is Windows' own firewall API and network list, which need no admin; the verdicts
//! ([`verdict`], [`tailscale_verdict`]) are pure, so every case is tested. The home verdict judges the profile of
//! the one adapter the PC's home address is on (not "is any network Public": a Hyper-V or WSL adapter is Public
//! and is not where a phone comes in). Adding a rule needs admin: [`allow`] starts Cab Deck again with admin rights
//! (Windows asks once, as setup does to copy the plugin; the installer starts it the same way), and that copy runs
//! `netsh.exe` directly ([`run_elevated`]: no shell, so nothing in the path is expanded). It first deletes the
//! block rules Windows makes for a program when its "allow access?" box is dismissed, which beat any allow rule,
//! and any rule of our names left by an install somewhere else.

use std::io;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::thread::JoinHandle;
use std::time::Duration;

use windows::Win32::Foundation::{CloseHandle, ERROR_BUFFER_OVERFLOW, ERROR_CANCELLED, WAIT_TIMEOUT};
use windows::Win32::NetworkManagement::IpHelper::{
    GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST, GetAdaptersAddresses,
    IP_ADAPTER_ADDRESSES_LH,
};
use windows::Win32::NetworkManagement::WindowsFirewall::{
    INetFwPolicy2, INetFwRule, NET_FW_ACTION_ALLOW, NET_FW_ACTION_BLOCK, NET_FW_PROFILE_TYPE2, NET_FW_RULE_DIR_IN,
    NetFwPolicy2,
};
use windows::Win32::Networking::NetworkListManager::{
    INetworkListManager, NLM_NETWORK_CATEGORY_DOMAIN_AUTHENTICATED, NLM_NETWORK_CATEGORY_PRIVATE, NetworkListManager,
};
use windows::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};
use windows::Win32::System::Com::{
    CLSCTX_ALL, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
};
use windows::Win32::System::Ole::IEnumVARIANT;
use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows::Win32::System::Threading::GetExitCodeProcess;
use windows::Win32::System::Threading::WaitForSingleObject;
use windows::Win32::System::Variant::{VARIANT, VT_DISPATCH};
use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
use windows::core::{GUID, HRESULT, HSTRING, Interface, PCWSTR, w};

/// The home rule's name: what the installer (`hooks.nsh`) and the button make, and look for.
pub const RULE_NAME: &str = "Cab Deck phone (home network)";
/// The Tailscale rule's name: the same program and ports, on any profile, for Tailscale's addresses only.
pub const TAILSCALE_RULE_NAME: &str = "Cab Deck phone (Tailscale)";
/// Tailscale's IPv4 range (what its own addresses are from), as `netsh` writes it.
pub const TAILSCALE_RANGE: &str = "100.64.0.0/10";
/// The argument Cab Deck is started again with, as administrator, to make the rules ([`run_elevated`]).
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
const ANY_PROFILE: i32 = DOMAIN | PRIVATE | PUBLIC;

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
    /// The home network's adapter is marked Public, where the rule doesn't apply: the player changes that in Windows.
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

/// What Windows Firewall does to a phone reaching Cab Deck over Tailscale, as the PC window shows it
/// (`Status::phone.tailscale_firewall`; absent without a Tailscale address).
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TailscaleFirewall {
    /// Tailscale's phones can get in (or the firewall is off for its adapter).
    Open,
    /// No rule (or a block rule) stops Tailscale's phones: the button makes the rule.
    NoRule,
    /// Not known yet (Windows' answer didn't come).
    Unknown,
}

impl TailscaleFirewall {
    /// As the watch keeps it; `3` is "no Tailscale address".
    fn to_u8(this: Option<Self>) -> u8 {
        match this {
            Some(Self::Open) => 0,
            Some(Self::NoRule) => 1,
            Some(Self::Unknown) => 2,
            None => 3,
        }
    }

    fn from_u8(value: u8) -> Option<Self> {
        match value {
            0 => Some(Self::Open),
            1 => Some(Self::NoRule),
            2 => Some(Self::Unknown),
            _ => None,
        }
    }
}

/// One network adapter's side of [`Facts`]: the address a phone comes in at, and what Windows says about it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Network {
    /// The adapter's Windows profile as a bit (`DOMAIN`, `PRIVATE`, `PUBLIC`); `0`: not known (the adapter wasn't
    /// found in the network list).
    pub profile: i32,
    /// The firewall is on for that profile (for a profile not known: for any of them).
    pub firewall_on: bool,
}

impl Network {
    /// The profiles to judge by: its own, or all of them while it isn't known.
    fn mask(self) -> i32 {
        if self.profile == 0 { ANY_PROFILE } else { self.profile }
    }
}

/// What was read from Windows, for [`verdict`] and [`tailscale_verdict`].
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Facts {
    /// The adapter the PC's home address is on (`None`: no home address).
    pub lan: Option<Network>,
    /// The adapter the PC's Tailscale address is on (`None`: no Tailscale address).
    pub tailscale: Option<Network>,
    /// Every rule named [`RULE_NAME`] or [`TAILSCALE_RULE_NAME`] (an install and the button may each have made one).
    pub our_rules: Vec<Rule>,
    /// The profiles (bits) with an enabled inbound block rule for this program.
    pub block_profiles: i32,
}

/// The parts of a firewall rule that matter here.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Rule {
    /// [`RULE_NAME`] or [`TAILSCALE_RULE_NAME`].
    pub name: String,
    pub enabled: bool,
    /// The profiles it applies on (`DOMAIN`, `PRIVATE`, `PUBLIC` bits).
    pub profiles: i32,
    /// The program path it names (empty: any program).
    pub program: String,
    /// Its local ports as Windows writes them (`8765-8769`, `8765,8766`, `*`).
    pub ports: String,
}

impl Facts {
    /// The rules named `name` that let `exe` in on `port`.
    fn working<'a>(&'a self, name: &'a str, exe: &'a Path, port: u16) -> impl Iterator<Item = &'a Rule> {
        self.our_rules.iter().filter(move |rule| {
            rule.name == name
                && rule.enabled
                && (rule.program.is_empty() || same_path(&rule.program, exe))
                && ports_cover(&rule.ports, port)
        })
    }
}

/// Whether a phone on the home network can reach the server on `port`, and if not, why. It is judged by the profile
/// of the adapter the PC's home address is on, and by nothing else on the PC: a Public Hyper-V or WSL adapter beside
/// a Private Wi-Fi is not where the phone comes in. In this order: a firewall that is off for that profile lets
/// everything in; a block rule beats an allow rule; then the home rule has to be on, for this program and port, and
/// apply on that profile (a Private rule does nothing on a Domain-only one); and on a Public adapter, where the home
/// rule doesn't apply, the answer is [`Firewall::PublicNetwork`], the player's to change, unless a rule covers Public.
pub fn verdict(facts: &Facts, exe: &Path, port: u16) -> Firewall {
    let Some(lan) = facts.lan.filter(|lan| lan.profile != 0) else { return Firewall::Unknown };
    if !lan.firewall_on {
        return Firewall::Open;
    }
    if facts.block_profiles & lan.profile != 0 {
        return Firewall::Blocked;
    }
    if facts.working(RULE_NAME, exe, port).any(|rule| rule.profiles & lan.profile != 0) {
        Firewall::Open
    } else if lan.profile == PUBLIC {
        Firewall::PublicNetwork
    } else {
        Firewall::NoRule
    }
}

/// Whether a phone over Tailscale can reach the server on `port`: `None` without a Tailscale address. The same order
/// as [`verdict`] (off, then blocked, then a rule), with Tailscale's own rule, which has to cover the adapter's
/// profile (every profile, while the adapter's isn't known).
pub fn tailscale_verdict(facts: &Facts, exe: &Path, port: u16) -> Option<TailscaleFirewall> {
    let network = facts.tailscale?;
    let mask = network.mask();
    if !network.firewall_on {
        return Some(TailscaleFirewall::Open);
    }
    if facts.block_profiles & mask != 0 {
        return Some(TailscaleFirewall::NoRule);
    }
    let covered = facts.working(TAILSCALE_RULE_NAME, exe, port).any(|rule| rule.profiles & mask == mask);
    Some(if covered { TailscaleFirewall::Open } else { TailscaleFirewall::NoRule })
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

/// The `netsh` calls the button makes with admin rights, as argument lists (never a command line a shell would
/// expand `%VARIABLES%` in).
#[derive(Debug, PartialEq)]
pub struct NetshCalls {
    /// First, whatever they find: every inbound rule for this program (Windows' own block rules among them) and every
    /// rule of our two names (one an install left for another path). They fail when there is nothing to delete.
    pub delete: Vec<Vec<String>>,
    /// Then ours, each of which has to work: the home rule (Private networks, the local subnet only) and the
    /// Tailscale rule (any profile, Tailscale's range only).
    pub add: Vec<Vec<String>>,
}

pub fn netsh_arguments(exe: &Path) -> NetshCalls {
    let exe = exe.display();
    let words = |words: &[&str]| words.iter().map(|word| (*word).to_owned()).collect::<Vec<_>>();
    let mut by_program = words(&["advfirewall", "firewall", "delete", "rule", "name=all", "dir=in"]);
    by_program.push(format!("program={exe}"));
    let by_name = |name: &str| {
        let mut call = words(&["advfirewall", "firewall", "delete", "rule"]);
        call.push(format!("name={name}"));
        call
    };
    let add = |name: &str, scope: &[&str]| {
        let mut call = words(&["advfirewall", "firewall", "add", "rule"]);
        call.push(format!("name={name}"));
        call.extend(words(&["dir=in", "action=allow", "protocol=TCP"]));
        call.push(format!("localport={PORTS}"));
        call.extend(words(scope));
        call.push(format!("program={exe}"));
        call.push("enable=yes".to_owned());
        call
    };
    let range = format!("remoteip={TAILSCALE_RANGE}");
    NetshCalls {
        delete: vec![by_program, by_name(RULE_NAME), by_name(TAILSCALE_RULE_NAME)],
        add: vec![
            add(RULE_NAME, &["profile=private", "remoteip=localsubnet"]),
            add(TAILSCALE_RULE_NAME, &["profile=any", range.as_str()]),
        ],
    }
}

/// What Cab Deck does when started as administrator with [`ALLOW_ARGUMENT`] (`args` as the process got them): makes
/// the rules for the exe it is, and returns the exit code to end with; `None` for any other start. It takes no path
/// from the command line: the exe is its own.
pub fn run_elevated(args: &[String]) -> Option<i32> {
    if args.get(1).map(String::as_str) != Some(ALLOW_ARGUMENT) || args.len() != 2 {
        return None;
    }
    let Ok(exe) = std::env::current_exe() else { return Some(2) };
    Some(match run_netsh(&exe) {
        Ok(()) => 0,
        Err(error) => {
            crate::log!("[firewall] couldn't make the rules: {error}");
            1
        }
    })
}

/// Runs the `netsh` calls ([`netsh_arguments`]): the deletes' own answers don't matter (they fail when there is
/// nothing to delete), the adds' do (both are tried, the first failure is the answer).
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
    let calls = netsh_arguments(exe);
    for delete in &calls.delete {
        let _ = std::process::Command::new(&netsh).args(delete).creation_flags(CREATE_NO_WINDOW).status();
    }
    let mut result = Ok(());
    for add in &calls.add {
        let status = std::process::Command::new(&netsh).args(add).creation_flags(CREATE_NO_WINDOW).status()?;
        if !status.success() && result.is_ok() {
            result = Err(io::Error::other(format!("netsh said {status}")));
        }
    }
    result
}

/// The Windows profile bit of the network the adapter owning `address` is connected to, from the network list
/// (`INetworkListManager`): the adapter is found by its address (`GetAdaptersAddresses`, whose `AdapterName` is the
/// GUID the network list calls the adapter's id), then its connection's network's category is read. `None`: the
/// address isn't on an adapter, or the adapter isn't in the list.
fn profile_of(address: IpAddr) -> Option<i32> {
    let adapter = adapter_guid(address)?;
    // SAFETY: plain COM calls on interfaces this function owns; COM is started on the calling thread (the watch's).
    unsafe {
        let manager: INetworkListManager = CoCreateInstance(&NetworkListManager, None, CLSCTX_ALL).ok()?;
        let connections = manager.GetNetworkConnections().ok()?;
        loop {
            let mut item = [None];
            let mut got = 0;
            if connections.Next(&mut item, Some(&mut got)).is_err() || got == 0 {
                return None;
            }
            let connection = item[0].take()?;
            if connection.GetAdapterId().ok()? == adapter {
                let category = connection.GetNetwork().ok()?.GetCategory().ok()?;
                return Some(match category {
                    NLM_NETWORK_CATEGORY_PRIVATE => PRIVATE,
                    NLM_NETWORK_CATEGORY_DOMAIN_AUTHENTICATED => DOMAIN,
                    _ => PUBLIC,
                });
            }
        }
    }
}

/// The adapter GUID that has the IPv4 `address` among its addresses.
fn adapter_guid(address: IpAddr) -> Option<GUID> {
    let IpAddr::V4(wanted) = address else { return None };
    let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
    // Eight-byte units: the list is structs with pointers, which want that alignment.
    let mut buffer: Vec<u64> = vec![0; 8 * 1024];
    for _ in 0..3 {
        let mut bytes = (buffer.len() * 8) as u32;
        // SAFETY: the buffer is ours, `bytes` is its size, and the call writes at most that many.
        let result = unsafe {
            GetAdaptersAddresses(
                0,
                flags,
                None,
                Some(buffer.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>()),
                &mut bytes,
            )
        };
        if result == ERROR_BUFFER_OVERFLOW.0 {
            buffer = vec![0; (bytes as usize).div_ceil(8)];
            continue;
        }
        if result != 0 {
            return None;
        }
        // SAFETY: the call succeeded, so the buffer holds a linked list of adapters, each with a list of unicast
        // addresses and a null-terminated ANSI name, all inside the buffer, which isn't touched while it is walked.
        unsafe {
            let mut adapter = buffer.as_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
            while let Some(current) = adapter.as_ref() {
                let mut unicast = current.FirstUnicastAddress;
                while let Some(entry) = unicast.as_ref() {
                    let socket = entry.Address.lpSockaddr;
                    if !socket.is_null() && (*socket).sa_family == AF_INET {
                        let v4 = &*socket.cast::<SOCKADDR_IN>();
                        if Ipv4Addr::from(v4.sin_addr.S_un.S_addr.to_ne_bytes()) == wanted {
                            return guid_of_name(&current.AdapterName.to_string().ok()?);
                        }
                    }
                    unicast = entry.Next;
                }
                adapter = current.Next;
            }
        }
        return None;
    }
    None
}

/// An adapter's `AdapterName` (`{3F2504E0-4F89-11D3-9A0C-0305E82C3301}`) as a GUID.
fn guid_of_name(name: &str) -> Option<GUID> {
    GUID::try_from(name.trim().trim_start_matches('{').trim_end_matches('}')).ok()
}

/// One adapter's [`Network`]: the profile of the network it is on, and whether the firewall is on for it.
///
/// # Safety
/// COM is started on the calling thread, and `policy` is live.
unsafe fn network_of(policy: &INetFwPolicy2, address: IpAddr) -> windows::core::Result<Network> {
    let profile = profile_of(address).unwrap_or(0);
    let mask = if profile == 0 { ANY_PROFILE } else { profile };
    let mut firewall_on = false;
    for bit in [DOMAIN, PRIVATE, PUBLIC] {
        // SAFETY: the caller's; a plain read.
        if mask & bit != 0 && unsafe { policy.get_FirewallEnabled(NET_FW_PROFILE_TYPE2(bit)) }?.as_bool() {
            firewall_on = true;
        }
    }
    Ok(Network { profile, firewall_on })
}

/// Reads what [`verdict`] needs from Windows Firewall and the network list (COM must be started on the calling
/// thread).
fn read_facts(exe: &Path) -> windows::core::Result<Facts> {
    // SAFETY: plain COM calls on interfaces this function owns; every string is a BSTR that lives past its call,
    // and the enumerator's VARIANTs are read only while they live.
    unsafe {
        let policy: INetFwPolicy2 = CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER)?;
        let mut facts = Facts::default();
        if let Some(address) = crate::phone::lan_address() {
            facts.lan = Some(network_of(&policy, address)?);
        }
        if let Some(address) = crate::phone::tailscale_address() {
            facts.tailscale = Some(network_of(&policy, address)?);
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
            facts.block_profiles |= blocked_profiles(&rule, exe).unwrap_or(0);
            // Every rule of our names, not only the first (`Rules::Item` gives one).
            if rule.Name().is_ok_and(|name| name == RULE_NAME || name == TAILSCALE_RULE_NAME)
                && let Some(ours) = our_rule(&rule)
            {
                facts.our_rules.push(ours);
            }
        }
        Ok(facts)
    }
}

/// The parts of one of our rules that the verdicts look at.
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
            name: rule.Name().ok()?.to_string(),
            enabled: rule.Enabled().ok()?.as_bool(),
            profiles: rule.Profiles().ok()?,
            program: rule.ApplicationName().map(|name| name.to_string()).unwrap_or_default(),
            ports: rule.LocalPorts().map(|ports| ports.to_string()).unwrap_or_default(),
        })
    }
}

/// The profiles an enabled inbound block rule for `exe` applies on (none: not such a rule).
///
/// # Safety
/// `rule` is a live firewall rule (COM).
unsafe fn blocked_profiles(rule: &INetFwRule, exe: &Path) -> windows::core::Result<i32> {
    // SAFETY: the caller's; the calls only read the rule.
    unsafe {
        let blocks = rule.Direction()? == NET_FW_RULE_DIR_IN
            && rule.Action()? == NET_FW_ACTION_BLOCK
            && rule.Enabled()?.as_bool()
            && same_path(&rule.ApplicationName()?.to_string(), exe);
        Ok(if blocks { rule.Profiles()? & ANY_PROFILE } else { 0 })
    }
}

/// Looks at the firewall every few seconds on a thread of its own, for the PC window's status.
pub struct Watch {
    latest: Arc<AtomicU8>,
    tailscale: Arc<AtomicU8>,
    /// Dropping it ends the thread.
    _stop: Sender<()>,
    _thread: Option<JoinHandle<()>>,
}

impl Watch {
    /// Starts watching for `exe` listening on `port`. A COM error reads as [`Firewall::Unknown`].
    pub fn start(exe: PathBuf, port: u16) -> Self {
        let latest = Arc::new(AtomicU8::new(Firewall::Unknown.to_u8()));
        let tailscale = Arc::new(AtomicU8::new(TailscaleFirewall::to_u8(None)));
        let (stop, stopped) = mpsc::channel::<()>();
        let (shared, shared_tailscale) = (latest.clone(), tailscale.clone());
        let thread = std::thread::Builder::new()
            .name("cabdeck-firewall".into())
            .spawn(move || {
                // SAFETY: once per thread, before any COM call on it; the thread ends with the run.
                let started = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
                loop {
                    let (now, tailscale_now) = match started.then(|| read_facts(&exe)) {
                        Some(Ok(facts)) => (verdict(&facts, &exe, port), tailscale_verdict(&facts, &exe, port)),
                        // A Tailscale address, if there is one, is judged the same way once Windows answers.
                        _ => (Firewall::Unknown, crate::phone::tailscale_address().map(|_| TailscaleFirewall::Unknown)),
                    };
                    shared.store(now.to_u8(), Ordering::Relaxed);
                    shared_tailscale.store(TailscaleFirewall::to_u8(tailscale_now), Ordering::Relaxed);
                    // Nothing is ever sent: a timeout is the next look, the sender dropping is the end.
                    if !matches!(stopped.recv_timeout(EVERY), Err(RecvTimeoutError::Timeout)) {
                        break;
                    }
                }
            })
            .ok();
        Self { latest, tailscale, _stop: stop, _thread: thread }
    }

    /// The latest verdict for the home network.
    pub fn get(&self) -> Firewall {
        Firewall::from_u8(self.latest.load(Ordering::Relaxed))
    }

    /// The latest verdict for Tailscale (`None`: no Tailscale address).
    pub fn tailscale(&self) -> Option<TailscaleFirewall> {
        TailscaleFirewall::from_u8(self.tailscale.load(Ordering::Relaxed))
    }
}

/// Makes the rules, with Windows' one admin prompt: this exe started again as administrator ([`run_elevated`]), waited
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

    const EXE: &str = r"C:\Users\p\AppData\Local\Cab Deck\cabdeck.exe";

    fn rule() -> Rule {
        Rule { name: RULE_NAME.into(), enabled: true, profiles: PRIVATE, program: EXE.into(), ports: PORTS.into() }
    }

    fn tailscale_rule() -> Rule {
        Rule { name: TAILSCALE_RULE_NAME.into(), profiles: ANY_PROFILE, ..rule() }
    }

    fn network(profile: i32) -> Network {
        Network { profile, firewall_on: true }
    }

    /// A Private home network, with the home rule: the good case.
    fn facts() -> Facts {
        Facts { lan: Some(network(PRIVATE)), our_rules: vec![rule()], ..Facts::default() }
    }

    fn check(facts: &Facts) -> Firewall {
        verdict(facts, Path::new(EXE), 8765)
    }

    fn check_tailscale(facts: &Facts) -> Option<TailscaleFirewall> {
        tailscale_verdict(facts, Path::new(EXE), 8765)
    }

    #[test]
    fn a_good_rule_on_a_private_network_is_open() {
        assert_eq!(check(&facts()), Firewall::Open);
    }

    #[test]
    fn a_private_wifi_beside_a_public_hyper_v_adapter_is_open() {
        // The old false alarm: the Hyper-V or WSL adapter is Public, the Wi-Fi the phone comes in on is Private. Only
        // the Wi-Fi's own profile is in the facts, so the other adapter can't change the answer.
        assert_eq!(check(&facts()), Firewall::Open);
    }

    #[test]
    fn a_public_wifi_is_the_networks_problem() {
        let public = Facts { lan: Some(network(PUBLIC)), ..facts() };
        assert_eq!(check(&public), Firewall::PublicNetwork);
        // Even with no rule: the rule is the second problem.
        assert_eq!(check(&Facts { our_rules: Vec::new(), ..public.clone() }), Firewall::PublicNetwork);
        // Unless a rule covers Public too.
        let everywhere = Rule { profiles: PRIVATE | PUBLIC, ..rule() };
        assert_eq!(check(&Facts { our_rules: vec![everywhere], ..public }), Firewall::Open);
    }

    #[test]
    fn a_firewall_that_is_off_wins_over_everything() {
        let off = Facts {
            lan: Some(Network { profile: PUBLIC, firewall_on: false }),
            block_profiles: PUBLIC,
            our_rules: Vec::new(),
            ..facts()
        };
        assert_eq!(check(&off), Firewall::Open);
    }

    #[test]
    fn a_block_rule_beats_our_rule_on_its_profile_only() {
        assert_eq!(check(&Facts { block_profiles: PRIVATE, ..facts() }), Firewall::Blocked);
        // A block on a profile the adapter isn't on does nothing here.
        assert_eq!(check(&Facts { block_profiles: PUBLIC, ..facts() }), Firewall::Open);
    }

    #[test]
    fn no_home_address_or_no_profile_is_not_known() {
        assert_eq!(check(&Facts { lan: None, ..facts() }), Firewall::Unknown);
        assert_eq!(check(&Facts { lan: Some(network(0)), ..facts() }), Firewall::Unknown);
    }

    #[test]
    fn a_rule_must_apply_on_the_adapters_profile() {
        // A domain-only network gets nothing from a private-only rule.
        let domain = Facts { lan: Some(network(DOMAIN)), ..facts() };
        assert_eq!(check(&domain), Firewall::NoRule);
        let both = Rule { profiles: DOMAIN | PRIVATE, ..rule() };
        assert_eq!(check(&Facts { our_rules: vec![both], ..domain }), Firewall::Open);
        // And a rule for domain networks only does nothing on a private one.
        let only_domain = Rule { profiles: DOMAIN, ..rule() };
        assert_eq!(check(&Facts { our_rules: vec![only_domain], ..facts() }), Firewall::NoRule);
    }

    #[test]
    fn any_of_our_rules_may_be_the_one_that_works() {
        let wrong = Rule { program: r"C:\other\cabdeck.exe".into(), ..rule() };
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
        assert_eq!(check(&with(Rule { program: r"C:\other\cabdeck.exe".into(), ..rule() })), Firewall::NoRule);
        assert_eq!(check(&with(Rule { ports: "9000-9001".into(), ..rule() })), Firewall::NoRule);
        // The Tailscale rule doesn't open the home network.
        assert_eq!(check(&with(tailscale_rule())), Firewall::NoRule);
    }

    #[test]
    fn the_program_is_compared_without_case() {
        let upper = Facts { our_rules: vec![Rule { program: EXE.to_uppercase(), ..rule() }], ..facts() };
        assert_eq!(check(&upper), Firewall::Open);
    }

    #[test]
    fn tailscale_is_absent_without_an_address_and_judged_apart_from_the_home_network() {
        assert_eq!(check_tailscale(&facts()), None);
        // The home rule alone is a Tailscale rule missing, with the home network open all the same.
        let missing = Facts { tailscale: Some(network(PUBLIC)), ..facts() };
        assert_eq!(check(&missing), Firewall::Open);
        assert_eq!(check_tailscale(&missing), Some(TailscaleFirewall::NoRule));
        let with_rule = Facts { our_rules: vec![rule(), tailscale_rule()], ..missing.clone() };
        assert_eq!(check_tailscale(&with_rule), Some(TailscaleFirewall::Open));
        assert_eq!(check(&with_rule), Firewall::Open);
    }

    #[test]
    fn the_tailscale_rule_must_work_on_the_adapters_profile_for_this_program() {
        let facts = |rule: Rule| Facts { tailscale: Some(network(PUBLIC)), our_rules: vec![rule], ..Facts::default() };
        assert_eq!(check_tailscale(&facts(tailscale_rule())), Some(TailscaleFirewall::Open));
        let bad = [
            Rule { enabled: false, ..tailscale_rule() },
            Rule { profiles: PRIVATE, ..tailscale_rule() },
            Rule { program: r"C:\other\cabdeck.exe".into(), ..tailscale_rule() },
            Rule { ports: "9000-9001".into(), ..tailscale_rule() },
        ];
        for rule in bad {
            assert_eq!(check_tailscale(&facts(rule)), Some(TailscaleFirewall::NoRule));
        }
        // On a Private adapter a Private-only copy of it is enough; with the profile not known, every one is needed.
        let private_only = Rule { profiles: PRIVATE, ..tailscale_rule() };
        let on = |profile: i32| Facts {
            tailscale: Some(network(profile)),
            our_rules: vec![private_only.clone()],
            ..Facts::default()
        };
        assert_eq!(check_tailscale(&on(PRIVATE)), Some(TailscaleFirewall::Open));
        assert_eq!(check_tailscale(&on(0)), Some(TailscaleFirewall::NoRule));
    }

    #[test]
    fn tailscale_follows_the_firewall_being_off_and_blocks() {
        let off = Facts { tailscale: Some(Network { profile: PUBLIC, firewall_on: false }), ..Facts::default() };
        assert_eq!(check_tailscale(&off), Some(TailscaleFirewall::Open));
        let blocked = Facts {
            tailscale: Some(network(PUBLIC)),
            our_rules: vec![tailscale_rule()],
            block_profiles: PUBLIC,
            ..Facts::default()
        };
        assert_eq!(check_tailscale(&blocked), Some(TailscaleFirewall::NoRule));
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
    fn the_button_deletes_old_rules_then_adds_a_home_rule_and_a_tailscale_rule() {
        let calls = netsh_arguments(Path::new(EXE));
        assert_eq!(calls.delete.len(), 3);
        assert_eq!(calls.delete[0][..6], ["advfirewall", "firewall", "delete", "rule", "name=all", "dir=in"]);
        assert_eq!(calls.delete[0][6], format!("program={EXE}"));
        assert!(calls.delete[1].contains(&format!("name={RULE_NAME}")));
        assert!(calls.delete[2].contains(&format!("name={TAILSCALE_RULE_NAME}")));
        assert_eq!(calls.add.len(), 2);
        for add in &calls.add {
            assert_eq!(add[..4], ["advfirewall", "firewall", "add", "rule"]);
            for part in [
                format!("program={EXE}"),
                "localport=8765-8769".to_owned(),
                "action=allow".to_owned(),
                "dir=in".to_owned(),
                "protocol=TCP".to_owned(),
            ] {
                assert!(add.contains(&part), "{part}");
            }
        }
        for part in [format!("name={RULE_NAME}"), "profile=private".to_owned(), "remoteip=localsubnet".to_owned()] {
            assert!(calls.add[0].contains(&part), "{part}");
        }
        for part in
            [format!("name={TAILSCALE_RULE_NAME}"), "profile=any".to_owned(), "remoteip=100.64.0.0/10".to_owned()]
        {
            assert!(calls.add[1].contains(&part), "{part}");
        }
    }

    #[test]
    fn a_path_is_one_argument_and_no_shell_sees_it() {
        // A path with %VARIABLES%, spaces and `&` stays one word of the list: nothing runs it through cmd.exe.
        let odd = Path::new(r"C:\Users\a & b\%TEMP%\cabdeck.exe");
        let calls = netsh_arguments(odd);
        let program = r"program=C:\Users\a & b\%TEMP%\cabdeck.exe".to_owned();
        assert_eq!(calls.delete[0].last().unwrap(), &program);
        assert!(calls.add.iter().all(|add| add.contains(&program)));
        let mut all = calls.delete.iter().chain(&calls.add).flatten();
        assert!(!all.any(|word| word == "cmd.exe" || word == "/c" || word == "&"));
    }

    #[test]
    fn only_the_exact_flag_starts_the_elevated_run() {
        let args = |rest: &[&str]| {
            std::iter::once("cabdeck.exe").chain(rest.iter().copied()).map(String::from).collect::<Vec<_>>()
        };
        assert_eq!(run_elevated(&args(&[])), None);
        assert_eq!(run_elevated(&args(&["--other"])), None);
        assert_eq!(run_elevated(&args(&[ALLOW_ARGUMENT, r"C:\somewhere\else.exe"])), None);
    }

    #[test]
    fn the_installer_asks_for_the_same_rules() {
        let hooks = include_str!("../../../app/installer/hooks.nsh");
        // It starts the installed program as administrator to make both rules (the one source of the rules' words),
        // and removes both by name when uninstalling.
        assert!(hooks.contains(ALLOW_ARGUMENT));
        assert!(hooks.contains(RULE_NAME));
        assert!(hooks.contains(TAILSCALE_RULE_NAME));
    }

    #[test]
    fn an_adapter_name_is_a_guid() {
        let guid = guid_of_name("{3F2504E0-4F89-11D3-9A0C-0305E82C3301}").unwrap();
        assert_eq!(guid, GUID::from_u128(0x3F2504E0_4F89_11D3_9A0C_0305E82C3301));
        assert_eq!(guid_of_name("3F2504E0-4F89-11D3-9A0C-0305E82C3301"), Some(guid));
        assert_eq!(guid_of_name("Ethernet"), None);
    }

    /// Reads this PC's real firewall: proves the COM calls work (`cargo test -- --ignored firewall`).
    #[test]
    #[ignore = "reads the real Windows Firewall"]
    fn reads_this_pcs_firewall() {
        // SAFETY: once on this test's own thread, before the COM calls.
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().unwrap();
        let facts = read_facts(Path::new(EXE)).expect("firewall read");
        eprintln!("{facts:?} -> {:?} / {:?}", check(&facts), check_tailscale(&facts));
    }

    #[test]
    fn verdicts_survive_the_atomic() {
        for each in [Firewall::Open, Firewall::NoRule, Firewall::Blocked, Firewall::PublicNetwork, Firewall::Unknown] {
            assert_eq!(Firewall::from_u8(each.to_u8()), each);
        }
        let each =
            [None, Some(TailscaleFirewall::Open), Some(TailscaleFirewall::NoRule), Some(TailscaleFirewall::Unknown)];
        for each in each {
            assert_eq!(TailscaleFirewall::from_u8(TailscaleFirewall::to_u8(each)), each);
        }
    }
}
