use reqwest::{header, Client, Url};
use std::net::IpAddr;
use std::time::Duration;

const LIMIT: usize = 5 * 1024 * 1024;

fn public(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v) => {
            let [a, b, c, _] = v.octets();
            !matches!(a, 0 | 10 | 127 | 224..=255)
                && !matches!(
                    (a, b),
                    (100, 64..=127) | (169, 254) | (172, 16..=31) | (192, 168) | (198, 18..=19)
                )
                && !matches!(
                    (a, b, c),
                    (192, 0, 0 | 2) | (192, 88, 99) | (198, 51, 100) | (203, 0, 113)
                )
        }
        IpAddr::V6(v) => {
            let [a, b, ..] = v.segments();
            (0x2000..=0x3fff).contains(&a)
                && a != 0x2002
                && !(a == 0x2001 && (b < 0x200 || b == 0xdb8))
                && !(0x3fff == a && b < 0x1000)
        }
    }
}

async fn download(mut url: Url) -> Result<String, &'static str> {
    for _ in 0..=5 {
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err("blocked");
        }
        let host = url.host_str().ok_or("blocked")?.trim_matches(['[', ']']);
        let port = url.port_or_known_default().ok_or("blocked")?;
        let addresses: Vec<_> = tokio::net::lookup_host((host, port))
            .await
            .map_err(|_| "network")?
            .collect();
        if addresses.is_empty() || addresses.iter().any(|a| !public(a.ip())) {
            return Err("blocked");
        }
        // Pin the checked addresses for this request. Check each redirect separately.
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addresses)
            .build()
            .map_err(|_| "network")?;
        let mut response = client
            .get(url.clone())
            .header(header::ACCEPT, "text/html")
            .send()
            .await
            .map_err(|_| "network")?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("network")?;
            url = url.join(location).map_err(|_| "blocked")?;
            continue;
        }
        if !response.status().is_success() {
            return Err("network");
        }
        let mime = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default();
        if !mime
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .eq_ignore_ascii_case("text/html")
        {
            return Err("unsupported_format");
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
            if bytes.len() + chunk.len() > LIMIT {
                return Err("too_large");
            }
            bytes.extend_from_slice(&chunk);
        }
        return String::from_utf8(bytes).map_err(|_| "unsupported_encoding");
    }
    Err("redirect_limit")
}

#[tauri::command]
pub async fn fetch_web_page(url: String) -> Result<String, &'static str> {
    let target = Url::parse(&url).map_err(|_| "blocked")?;
    tokio::time::timeout(Duration::from_secs(15), download(target))
        .await
        .map_err(|_| "timeout")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_destinations() {
        for address in [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "fc00::1",
            "::ffff:192.168.0.1",
            "fe80::1",
            "2002::1",
        ] {
            assert!(!public(address.parse().unwrap()));
        }
        assert!(public("1.1.1.1".parse().unwrap()));
    }
}
