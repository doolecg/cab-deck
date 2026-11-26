//! https for the phone server, as an opt-in "advanced" step (docs/design/02-08-weight-https-app.md, B2).
//!
//! Why: Chrome installs a web page as a real app, and a page may run a service worker or keep the screen awake,
//! only from a secure origin. A home network has no name a certificate authority would sign, so Cab Deck makes its
//! own authority for this PC and the player installs it on the phone once:
//!
//! - **The authority** (`ca.der`, `ca.key`, in the `phone-tls` folder of the app's data): ECDSA P-256, ten years,
//!   made on first use. Its key is protected with Windows' DPAPI for this user (`ca.key` read on another account
//!   or PC is noise), and a key that can't be unprotected means a new authority. Its *critical* name constraints let
//!   it vouch only for the private ranges (10/8, 172.16/12, 192.168/16, 169.254/16, 127/8, fc00::/7, fe80::/10),
//!   Tailscale's (100.64/10, fd7a:115c:a1e0::/48) and `localhost`: a phone that trusts it can't be shown a certificate
//!   for a bank by whoever got hold of the key. An authority made before Tailscale was added lacks its ranges, so one
//!   whose certificate doesn't have them is replaced ([`has_tailscale_ranges`]), and the phone is asked to install
//!   the new one.
//! - **The leaf** (the certificate the server shows): made at every start, never kept, for the PC's address on the
//!   home network, its Tailscale address if it has one, `127.0.0.1` and `localhost`, for server use only, 397 days (iOS refuses more than 398).
//!   The PC has to be restarted within the year, which the game's own start does.
//!
//! The server listens on one port for both: [`is_tls`] peeks the first byte of a connection (`0x16`, a TLS
//! handshake, never the first byte of an HTTP request) and the connection is then served as TLS ([`accept`]) or
//! as plain http. Nothing here runs unless the setting is on.
//!
//! rustls with `ring` (no C build), rcgen to make the certificates.

use std::io::{self, Write};
use std::net::{IpAddr, Ipv4Addr, TcpStream};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use rcgen::{
    BasicConstraints, CertificateParams, CidrSubnet, DistinguishedName, DnType, ExtendedKeyUsagePurpose,
    GeneralSubtree, IsCa, Issuer, KeyPair, KeyUsagePurpose, NameConstraints, PKCS_ECDSA_P256_SHA256, SanType,
};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::{ServerConfig, ServerConnection, StreamOwned};
use time::OffsetDateTime;
use windows::Win32::Foundation::{HLOCAL, LocalFree};
use windows::Win32::Security::Cryptography::{
    CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
};
use windows::core::w;

/// The folder under the app's data directory.
pub(crate) const FOLDER: &str = "phone-tls";
/// What the phone's certificate list calls the authority.
const CA_NAME: &str = "Cab Deck";
const CA_YEARS: u64 = 10;
const LEAF_DAYS: u64 = 397;
const DAY: Duration = Duration::from_secs(24 * 60 * 60);
/// An authority this old is replaced (a year before it runs out, so a phone is asked to trust a new one in time).
const CA_REPLACED_AFTER: Duration = Duration::from_secs(9 * 365 * 24 * 60 * 60);
/// The file the phone downloads the authority as.
pub(crate) const CA_PATH: &str = "/cab-deck.crt";

/// Tailscale's IPv4 range (100.64.0.0/10), as address and mask in the authority's name constraints.
const TAILSCALE_V4: ([u8; 4], [u8; 4]) = ([100, 64, 0, 0], [255, 192, 0, 0]);
/// Tailscale's IPv6 range (`fd7a:115c:a1e0::/48`), as address and mask.
const TAILSCALE_V6: ([u8; 16], [u8; 16]) = (
    [0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
);

/// What a running server needs for https.
pub(crate) struct Tls {
    pub config: Arc<ServerConfig>,
    /// The authority's certificate, as a phone installs it.
    pub ca_der: Vec<u8>,
}

/// The authority and a fresh leaf for `addresses` (the private and Tailscale ones among them, and `127.0.0.1`), the
/// authority made first if `dir` has none (or a key that can't be unprotected, or one that doesn't belong to its
/// certificate, or one nine years old, or one made before Tailscale's ranges were among its constraints).
pub(crate) fn load_or_create(dir: &Path, addresses: &[IpAddr]) -> io::Result<Tls> {
    std::fs::create_dir_all(dir)?;
    let (ca_der, ca_key) = match load_authority(dir) {
        Some(found) => found,
        None => make_authority(dir)?,
    };
    let issuer = Issuer::new(authority_params(), ca_key);
    let (leaf_der, leaf_key) = make_leaf(&issuer, addresses)?;
    let config = server_config(leaf_der, leaf_key)?;
    Ok(Tls { config: Arc::new(config), ca_der })
}

fn failed(error: impl std::fmt::Display) -> io::Error {
    io::Error::other(error.to_string())
}

/// The authority's own description: fixed, so the same key signs leaves that chain to the certificate on disk
/// (a leaf names its issuer by this name, and is checked against the certificate's key).
fn authority_params() -> CertificateParams {
    let mut params = CertificateParams::default();
    let mut name = DistinguishedName::new();
    name.push(DnType::OrganizationName, CA_NAME);
    name.push(DnType::CommonName, "Cab Deck phone certificate");
    params.distinguished_name = name;
    params.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    params.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
    // rcgen writes the extension critical, which is what makes a client that doesn't know it refuse the authority
    // rather than ignore the limit.
    params.name_constraints = Some(NameConstraints {
        permitted_subtrees: vec![
            GeneralSubtree::IpAddress(CidrSubnet::V4([10, 0, 0, 0], [255, 0, 0, 0])),
            GeneralSubtree::IpAddress(CidrSubnet::V4([172, 16, 0, 0], [255, 240, 0, 0])),
            GeneralSubtree::IpAddress(CidrSubnet::V4([192, 168, 0, 0], [255, 255, 0, 0])),
            GeneralSubtree::IpAddress(CidrSubnet::V4([169, 254, 0, 0], [255, 255, 0, 0])),
            GeneralSubtree::IpAddress(CidrSubnet::V4([127, 0, 0, 0], [255, 0, 0, 0])),
            GeneralSubtree::IpAddress(CidrSubnet::V4(TAILSCALE_V4.0, TAILSCALE_V4.1)),
            GeneralSubtree::IpAddress(CidrSubnet::V6(TAILSCALE_V6.0, TAILSCALE_V6.1)),
            GeneralSubtree::IpAddress(CidrSubnet::V6(
                [0xfc, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                [0xfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            )),
            GeneralSubtree::IpAddress(CidrSubnet::V6(
                [0xfe, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                [0xff, 0xc0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            )),
            GeneralSubtree::DnsName("localhost".to_owned()),
        ],
        excluded_subtrees: Vec::new(),
    });
    params
}

/// A time as rcgen wants it.
fn at(time: SystemTime) -> OffsetDateTime {
    OffsetDateTime::from(time)
}

/// Makes the authority and keeps it: the certificate as it is, the key protected.
fn make_authority(dir: &Path) -> io::Result<(Vec<u8>, KeyPair)> {
    let key = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256).map_err(failed)?;
    let mut params = authority_params();
    let now = SystemTime::now();
    // A day back: a phone whose clock is a little behind still takes it.
    params.not_before = at(now - DAY);
    params.not_after = at(now + DAY * 365 * CA_YEARS as u32);
    let certificate = params.self_signed(&key).map_err(failed)?;
    let der = certificate.der().to_vec();
    let protected = protect(&key.serialize_der())?;
    // The key first: a certificate without its key is only ever replaced, a key without a certificate never used.
    std::fs::write(dir.join("ca.key"), protected)?;
    std::fs::write(dir.join("ca.der"), &der)?;
    Ok((der, key))
}

/// The authority on disk, if it is whole, young enough, and its key unprotects (on this account, on this PC) and
/// is the certificate's own.
fn load_authority(dir: &Path) -> Option<(Vec<u8>, KeyPair)> {
    let der_path = dir.join("ca.der");
    let age = std::fs::metadata(&der_path).ok()?.modified().ok()?.elapsed().ok()?;
    if age > CA_REPLACED_AFTER {
        return None;
    }
    let der = std::fs::read(&der_path).ok()?;
    if !has_tailscale_ranges(&der) {
        return None;
    }
    let secret = unprotect(&std::fs::read(dir.join("ca.key")).ok()?).ok()?;
    let key = KeyPair::from_pkcs8_der_and_sign_algo(&PrivatePkcs8KeyDer::from(secret), &PKCS_ECDSA_P256_SHA256).ok()?;
    // The certificate holds the key's public half whole.
    let public = rcgen::PublicKeyData::subject_public_key_info(&key);
    der.windows(public.len()).any(|window| window == public.as_slice()).then_some((der, key))
}

/// Whether the authority's certificate lists Tailscale's two ranges among its name constraints (address then mask, as
/// DER holds them). One made earlier doesn't, and a leaf for a Tailscale address under it is refused by every client.
fn has_tailscale_ranges(der: &[u8]) -> bool {
    let holds = |(address, mask): (&[u8], &[u8])| {
        let wanted = [address, mask].concat();
        der.windows(wanted.len()).any(|window| window == wanted.as_slice())
    };
    holds((&TAILSCALE_V4.0, &TAILSCALE_V4.1)) && holds((&TAILSCALE_V6.0, &TAILSCALE_V6.1))
}

/// Whether an address may be in the leaf: inside what the authority may vouch for (a name outside it makes a
/// certificate every client refuses).
pub(crate) fn permitted(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => {
            v4.is_loopback() || v4.is_private() || v4.is_link_local() || crate::phone::is_tailscale(address)
        }
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            first & 0xfe00 == 0xfc00 || first & 0xffc0 == 0xfe80
        }
    }
}

/// The certificate the server shows: for `addresses` (those the authority permits), `127.0.0.1` and `localhost`.
fn make_leaf(issuer: &Issuer<'_, KeyPair>, addresses: &[IpAddr]) -> io::Result<(Vec<u8>, KeyPair)> {
    let key = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256).map_err(failed)?;
    let mut params = CertificateParams::default();
    let mut name = DistinguishedName::new();
    name.push(DnType::OrganizationName, CA_NAME);
    name.push(DnType::CommonName, "Cab Deck phone server");
    params.distinguished_name = name;
    let mut names = vec![SanType::DnsName("localhost".try_into().map_err(failed)?)];
    let mut wanted: Vec<IpAddr> = vec![Ipv4Addr::LOCALHOST.into()];
    wanted.extend(addresses.iter().copied().filter(|address| permitted(*address)));
    wanted.dedup();
    for address in wanted {
        if !names.contains(&SanType::IpAddress(address)) {
            names.push(SanType::IpAddress(address));
        }
    }
    params.subject_alt_names = names;
    params.is_ca = IsCa::NoCa;
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    let now = SystemTime::now();
    // An hour back, not a day: iOS counts the whole span, and takes 398 days at most.
    params.not_before = at(now - DAY / 24);
    params.not_after = at(now + DAY * LEAF_DAYS as u32);
    let certificate = params.signed_by(&key, issuer).map_err(failed)?;
    Ok((certificate.der().to_vec(), key))
}

/// What a connection that is TLS is served with: one certificate, http/1.1.
fn server_config(leaf_der: Vec<u8>, leaf_key: KeyPair) -> io::Result<ServerConfig> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let key = PrivateKeyDer::from(PrivatePkcs8KeyDer::from(leaf_key.serialize_der()));
    let mut config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(failed)?
        .with_no_client_auth()
        .with_single_cert(vec![CertificateDer::from(leaf_der)], key)
        .map_err(failed)?;
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(config)
}

/// Whether the connection begins a TLS handshake: its first byte, not read off, is `0x16` (a handshake record; an
/// HTTP request begins with a letter). `Err`: nothing came (the read timeout) or the peer went.
pub(crate) fn is_tls(stream: &TcpStream) -> io::Result<bool> {
    let mut first = [0u8; 1];
    match stream.peek(&mut first)? {
        0 => Err(io::ErrorKind::UnexpectedEof.into()),
        _ => Ok(first[0] == 0x16),
    }
}

/// A connection as TLS: the handshake happens on its first read.
pub(crate) fn accept(
    config: &Arc<ServerConfig>,
    stream: TcpStream,
) -> io::Result<StreamOwned<ServerConnection, TcpStream>> {
    Ok(StreamOwned::new(ServerConnection::new(config.clone()).map_err(failed)?, stream))
}

/// Ends a TLS connection: the close alert, so a client reading to the end knows the answer wasn't cut short.
pub(crate) fn close(stream: &mut StreamOwned<ServerConnection, TcpStream>) {
    stream.conn.send_close_notify();
    let _ = stream.flush();
}

/// `data` protected for this Windows user (DPAPI): only this account on this PC can unprotect it.
fn protect(data: &[u8]) -> io::Result<Vec<u8>> {
    transform(data, true)
}

/// What [`protect`] made. `Err` on another account, another PC, or a damaged file.
fn unprotect(data: &[u8]) -> io::Result<Vec<u8>> {
    transform(data, false)
}

fn transform(data: &[u8], protecting: bool) -> io::Result<Vec<u8>> {
    let input =
        CRYPT_INTEGER_BLOB { cbData: u32::try_from(data.len()).map_err(failed)?, pbData: data.as_ptr().cast_mut() };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    // SAFETY: `input` points into `data`, which outlives the call, and DPAPI only reads it (the `*mut` is the
    // blob type's). `output` is DPAPI's to fill: on success it holds `cbData` bytes at `pbData`, allocated for us
    // to free with `LocalFree`, which is done once, below, after the copy.
    let result = unsafe {
        if protecting {
            CryptProtectData(
                &input,
                w!("Cab Deck phone certificate"),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        }
    };
    result.map_err(failed)?;
    // SAFETY: the call succeeded, so `output` is `cbData` readable bytes at `pbData`; they are copied before the
    // buffer is freed, and not used after.
    unsafe {
        let copy = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(copy)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::phone::{PhoneHub, PhoneServer};
    use std::io::Read;
    use std::net::SocketAddr;
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cabdeck-phone-tls-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn lan() -> IpAddr {
        "192.168.1.20".parse().unwrap()
    }

    /// DER's `OID 2.5.29.30 (nameConstraints)` followed by `BOOLEAN TRUE`: the extension is marked critical.
    const CRITICAL_NAME_CONSTRAINTS: [u8; 8] = [0x06, 0x03, 0x55, 0x1d, 0x1e, 0x01, 0x01, 0xff];

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        haystack.windows(needle.len()).any(|window| window == needle)
    }

    /// A client that trusts only `ca_der` (what a phone does once the certificate is installed).
    fn client(ca_der: &[u8]) -> Arc<rustls::ClientConfig> {
        let mut roots = rustls::RootCertStore::empty();
        roots.add(CertificateDer::from(ca_der.to_vec())).unwrap();
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        Arc::new(
            rustls::ClientConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .unwrap()
                .with_root_certificates(roots)
                .with_no_client_auth(),
        )
    }

    /// One https request to the server on `port`, trusting `ca_der`, as the text of the whole answer.
    fn https(config: &Arc<rustls::ClientConfig>, port: u16, request: &str) -> io::Result<String> {
        let name = rustls::pki_types::ServerName::IpAddress(Ipv4Addr::LOCALHOST.into());
        let connection = rustls::ClientConnection::new(config.clone(), name).map_err(failed)?;
        let socket = TcpStream::connect(("127.0.0.1", port))?;
        socket.set_read_timeout(Some(Duration::from_secs(5)))?;
        let mut stream = StreamOwned::new(connection, socket);
        stream.write_all(request.as_bytes())?;
        let mut text = String::new();
        stream.read_to_string(&mut text)?;
        Ok(text)
    }

    fn page_request(port: u16) -> String {
        format!("GET /phone.html HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")
    }

    fn start(name: &str, tls: Option<Tls>) -> (PhoneServer, ()) {
        let root = temp_dir(&format!("root-{name}"));
        std::fs::write(root.join("phone.html"), b"<!doctype html><title>real phone page</title>").unwrap();
        let address: SocketAddr = (Ipv4Addr::LOCALHOST, 0).into();
        let pairing = Arc::new(crate::phone::Pairing::with_code("424242".into()));
        let server =
            PhoneServer::start_on(&[address], PhoneHub::new(), pairing, temp_dir(&format!("maps-{name}")), Some(root))
                .unwrap();
        server.set_tls(tls.map(Arc::new));
        (server, ())
    }

    #[test]
    fn the_authority_is_constrained_critically_and_the_leaf_names_the_addresses() {
        let dir = temp_dir("names");
        let tls = load_or_create(&dir, &[lan(), "8.8.8.8".parse().unwrap(), lan()]).unwrap();
        assert!(contains(&tls.ca_der, &CRITICAL_NAME_CONSTRAINTS), "name constraints critical");
        // The private ranges, as address and mask, and localhost.
        assert!(contains(&tls.ca_der, &[192, 168, 0, 0, 255, 255, 0, 0]));
        assert!(contains(&tls.ca_der, &[172, 16, 0, 0, 255, 240, 0, 0]));
        assert!(contains(&tls.ca_der, b"localhost"));
        // Tailscale's: 100.64/10, and fd7a:115c:a1e0::/48 (address then mask).
        assert!(contains(&tls.ca_der, &[100, 64, 0, 0, 255, 192, 0, 0]));
        assert!(contains(&tls.ca_der, &[0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0, 0, 0]));
        assert!(has_tailscale_ranges(&tls.ca_der));
        let leaf = leaf_der(&dir, &[lan(), "8.8.8.8".parse().unwrap()]);
        assert!(!contains(&leaf, &CRITICAL_NAME_CONSTRAINTS[..5]), "a leaf has no constraints of its own");
        assert!(contains(&leaf, &[192, 168, 1, 20]), "the PC's address");
        assert!(contains(&leaf, &[127, 0, 0, 1]));
        assert!(contains(&leaf, b"localhost"));
        assert!(!contains(&leaf, &[8, 8, 8, 8]), "an address the authority can't vouch for is left out");
        // Server use only.
        assert!(contains(&leaf, &[0x06, 0x08, 0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01]), "serverAuth");
    }

    #[test]
    fn the_leaf_names_the_tailscale_address_and_an_authority_without_its_range_is_replaced() {
        let dir = temp_dir("tailscale");
        let tailscale: IpAddr = "100.101.102.103".parse().unwrap();
        let first = load_or_create(&dir, &[lan(), tailscale]).unwrap();
        assert!(permitted(tailscale) && permitted("fd7a:115c:a1e0::5".parse().unwrap()));
        assert!(!permitted("100.128.0.1".parse().unwrap()));
        let leaf = leaf_der(&dir, &[lan(), tailscale]);
        assert!(contains(&leaf, &[100, 101, 102, 103]), "the Tailscale address is a name of the leaf");
        // An authority made before the ranges were added (its constraint bytes changed in place, so the key still
        // fits the certificate) is made again, not kept: a leaf for a Tailscale address would be refused under it.
        let mut old = first.ca_der.clone();
        let at = old.windows(8).position(|w| w == [100, 64, 0, 0, 255, 192, 0, 0]).unwrap();
        old[at..at + 4].copy_from_slice(&[100, 65, 0, 0]);
        assert!(!has_tailscale_ranges(&old));
        std::fs::write(dir.join("ca.der"), &old).unwrap();
        let second = load_or_create(&dir, &[lan(), tailscale]).unwrap();
        assert_ne!(second.ca_der, old);
        assert!(has_tailscale_ranges(&second.ca_der));
        assert_eq!(std::fs::read(dir.join("ca.der")).unwrap(), second.ca_der);
        // And the new one is kept on the next start.
        assert_eq!(load_or_create(&dir, &[lan()]).unwrap().ca_der, second.ca_der);
    }

    /// A leaf signed under the authority in `dir`.
    fn leaf_der(dir: &Path, addresses: &[IpAddr]) -> Vec<u8> {
        let (_, key) = load_authority(dir).expect("the authority was kept");
        make_leaf(&Issuer::new(authority_params(), key), addresses).unwrap().0
    }

    #[test]
    fn the_authority_is_kept_and_a_new_leaf_chains_to_it() {
        let dir = temp_dir("kept");
        let first = load_or_create(&dir, &[lan()]).unwrap();
        let second = load_or_create(&dir, &[lan()]).unwrap();
        assert_eq!(first.ca_der, second.ca_der, "the same authority on the next start");
        // Each leaf is checked by a client that has only the one authority.
        let (server, _) = start("kept", Some(second));
        let port = server.port();
        let trusting = client(&first.ca_der);
        for _ in 0..2 {
            assert!(https(&trusting, port, &page_request(port)).unwrap().contains("200 OK"));
        }
        drop(server);
        let third = load_or_create(&dir, &[lan()]).unwrap();
        let (server, _) = start("kept2", Some(third));
        let port = server.port();
        assert!(https(&trusting, port, &page_request(port)).unwrap().contains("200 OK"), "a reissued leaf");
    }

    #[test]
    fn a_key_that_cannot_be_unprotected_makes_a_new_authority() {
        let dir = temp_dir("lost");
        let first = load_or_create(&dir, &[lan()]).unwrap();
        std::fs::write(dir.join("ca.key"), b"not what DPAPI wrote").unwrap();
        let second = load_or_create(&dir, &[lan()]).unwrap();
        assert_ne!(first.ca_der, second.ca_der);
        assert_eq!(std::fs::read(dir.join("ca.der")).unwrap(), second.ca_der);
        // Another key under the old certificate is no authority either.
        std::fs::write(dir.join("ca.der"), &first.ca_der).unwrap();
        let third = load_or_create(&dir, &[lan()]).unwrap();
        assert_ne!(third.ca_der, first.ca_der);
    }

    #[test]
    fn the_key_is_not_on_disk_as_it_is() {
        let dir = temp_dir("key");
        load_or_create(&dir, &[lan()]).unwrap();
        let stored = std::fs::read(dir.join("ca.key")).unwrap();
        let secret = unprotect(&stored).unwrap();
        assert_ne!(stored, secret);
        // PKCS#8 of an EC key: a DER sequence.
        assert_eq!(secret[0], 0x30);
        assert!(unprotect(b"garbage").is_err());
    }

    #[test]
    fn protect_and_unprotect_round_trip() {
        for data in [&b""[..], b"x", &[7u8; 5000]] {
            let protected = protect(data).unwrap();
            assert_ne!(protected, data);
            assert_eq!(unprotect(&protected).unwrap(), data);
        }
    }

    #[test]
    fn a_client_that_trusts_the_authority_gets_the_page_and_plain_http_still_works() {
        let dir = temp_dir("both");
        let tls = load_or_create(&dir, &[lan()]).unwrap();
        let ca = tls.ca_der.clone();
        let (server, _) = start("both", Some(tls));
        let port = server.port();
        let secure = https(&client(&ca), port, &page_request(port)).unwrap();
        assert!(secure.starts_with("HTTP/1.1 200 OK"), "{secure}");
        assert!(secure.contains("real phone page"));
        assert!(secure.contains("Content-Security-Policy"));
        // The same port, plain.
        let mut plain = TcpStream::connect(("127.0.0.1", port)).unwrap();
        plain.write_all(page_request(port).as_bytes()).unwrap();
        let mut text = String::new();
        plain.read_to_string(&mut text).unwrap();
        assert!(text.starts_with("HTTP/1.1 200 OK") && text.contains("real phone page"), "{text}");
    }

    #[test]
    fn a_client_that_does_not_trust_the_authority_is_refused() {
        let dir = temp_dir("untrusted");
        let tls = load_or_create(&dir, &[lan()]).unwrap();
        let (server, _) = start("untrusted", Some(tls));
        let port = server.port();
        let other = load_or_create(&temp_dir("other-authority"), &[lan()]).unwrap();
        assert!(https(&client(&other.ca_der), port, &page_request(port)).is_err());
    }

    #[test]
    fn the_authority_cannot_vouch_for_a_name_outside_its_ranges() {
        let dir = temp_dir("limits");
        let tls = load_or_create(&dir, &[lan()]).unwrap();
        let (_, key) = load_authority(&dir).unwrap();
        let issuer = Issuer::new(authority_params(), key);
        // A certificate for the internet's address, signed by the key anyway, is refused by the client.
        let mut params = CertificateParams::default();
        params.subject_alt_names = vec![SanType::DnsName("example.com".try_into().unwrap())];
        params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        let rogue_key = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256).unwrap();
        let rogue = params.signed_by(&rogue_key, &issuer).unwrap();
        let config = server_config(rogue.der().to_vec(), rogue_key).unwrap();
        let (server, _) = start("limits", None);
        server.set_tls(Some(Arc::new(Tls { config: Arc::new(config), ca_der: tls.ca_der.clone() })));
        let port = server.port();
        // The name it is asked for is the one it has; the constraint, not the name, is what fails.
        let name = rustls::pki_types::ServerName::try_from("example.com").unwrap();
        let connection = rustls::ClientConnection::new(client(&tls.ca_der), name).unwrap();
        let socket = TcpStream::connect(("127.0.0.1", port)).unwrap();
        socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut stream = StreamOwned::new(connection, socket);
        let sent = stream.write_all(page_request(port).as_bytes());
        let mut text = String::new();
        let read = stream.read_to_string(&mut text);
        assert!(sent.is_err() || read.is_err(), "the handshake should fail: {text}");
    }

    #[test]
    fn with_it_off_there_is_no_tls_and_no_certificate() {
        let (server, _) = start("off", None);
        let port = server.port();
        let trusting = client(&load_or_create(&temp_dir("off-ca"), &[lan()]).unwrap().ca_der);
        assert!(https(&trusting, port, &page_request(port)).is_err(), "no TLS");
        let mut plain = TcpStream::connect(("127.0.0.1", port)).unwrap();
        plain.write_all(format!("GET {CA_PATH} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").as_bytes()).unwrap();
        let mut text = String::new();
        plain.read_to_string(&mut text).unwrap();
        assert!(text.starts_with("HTTP/1.1 404"), "{text}");
    }

    #[test]
    fn the_certificate_is_downloaded_without_a_token_as_an_attachment() {
        let dir = temp_dir("download");
        let tls = load_or_create(&dir, &[lan()]).unwrap();
        let ca = tls.ca_der.clone();
        let (server, _) = start("download", Some(tls));
        let port = server.port();
        let mut plain = TcpStream::connect(("127.0.0.1", port)).unwrap();
        plain.write_all(format!("GET {CA_PATH} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").as_bytes()).unwrap();
        let mut bytes = Vec::new();
        plain.read_to_end(&mut bytes).unwrap();
        let at = bytes.windows(4).position(|window| window == b"\r\n\r\n").unwrap();
        let head = String::from_utf8_lossy(&bytes[..at]).to_ascii_lowercase();
        assert!(head.starts_with("http/1.1 200"), "{head}");
        assert!(head.contains("content-type: application/x-x509-ca-cert"));
        assert!(head.contains("content-disposition: attachment"));
        assert_eq!(&bytes[at + 4..], ca.as_slice());
    }

    #[test]
    fn a_connection_that_says_nothing_is_dropped_not_waited_on_for_ever() {
        let (server, _) = start("quiet", None);
        // Reads nothing and closes: the server's thread must not hang the drop below.
        let silent = TcpStream::connect(("127.0.0.1", server.port())).unwrap();
        drop(silent);
        drop(server);
    }
}
