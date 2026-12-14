use super::{read_upload_file, ImageError};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

type HmacSha256 = Hmac<sha2::Sha256>;

#[derive(Clone, Serialize, Deserialize)]
pub struct S3Config {
    pub provider: String,
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
    pub custom_path: Option<String>,
    pub use_ssl: bool,
}

impl std::fmt::Debug for S3Config {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("S3Config")
            .field("provider", &self.provider)
            .field("endpoint", &self.endpoint)
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .field("access_key", &self.access_key)
            .field("secret_key", &"<redacted>")
            .field("custom_path", &self.custom_path)
            .field("use_ssl", &self.use_ssl)
            .finish()
    }
}

pub async fn upload(file_path: &str, config: S3Config) -> Result<String, ImageError> {
    if config.endpoint.is_empty()
        || config.bucket.is_empty()
        || config.access_key.is_empty()
        || config.secret_key.is_empty()
    {
        return Err(ImageError::Api("S3 credentials not configured".into()));
    }

    let path = Path::new(file_path);
    let file_data = read_upload_file(path).await?;
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| ImageError::Api("Image file has no valid name".into()))?
        .to_string();

    let now = Utc::now();
    let timestamp = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date = now.format("%Y%m%d").to_string();

    let object_key = match &config.custom_path {
        Some(path) if !path.trim_matches('/').is_empty() => {
            let path = path.trim_matches('/');
            format!("{}/{}", path, file_name)
        }
        _ => file_name.clone(),
    };
    let encoded_key = object_key
        .split('/')
        .map(|segment| urlencoding::encode(segment).into_owned())
        .collect::<Vec<_>>()
        .join("/");

    let endpoint = reqwest::Url::parse(config.endpoint.trim())
        .map_err(|error| ImageError::Api(format!("S3 endpoint 无效：{error}")))?;
    if endpoint.scheme() != "https" {
        return Err(ImageError::Api(
            "S3 endpoint 必须使用 HTTPS，已拒绝明文发送访问密钥与图片".into(),
        ));
    }
    if !endpoint.username().is_empty() || endpoint.password().is_some() {
        return Err(ImageError::Api(
            "S3 endpoint 不能包含用户名或密码".into(),
        ));
    }
    if endpoint.query().is_some() || endpoint.fragment().is_some() {
        return Err(ImageError::Api(
            "S3 endpoint 不能包含查询参数或片段".into(),
        ));
    }
    let endpoint_host = endpoint
        .host_str()
        .ok_or_else(|| ImageError::Api("S3 endpoint 缺少主机名".into()))?
        .to_string();
    let connect_host = endpoint_host.trim_matches(['[', ']']).to_string();
    if connect_host.eq_ignore_ascii_case("localhost")
        || connect_host.ends_with(".localhost")
        || connect_host.ends_with(".local")
        || connect_host.ends_with(".internal")
    {
        return Err(ImageError::Api(
            "已拒绝访问本地/内网 S3 endpoint".into(),
        ));
    }
    if let Ok(ip) = connect_host.parse::<std::net::IpAddr>() {
        if crate::commands::is_blocked_remote_ip(ip) {
            return Err(ImageError::Api(
                "已拒绝访问本地/内网 S3 endpoint".into(),
            ));
        }
    }
    let port = endpoint
        .port_or_known_default()
        .ok_or_else(|| ImageError::Api("S3 endpoint 缺少端口".into()))?;
    let resolved: Vec<std::net::SocketAddr> = tokio::net::lookup_host((connect_host.as_str(), port))
        .await
        .map_err(|_| ImageError::Api("无法解析 S3 endpoint 主机名".into()))?
        .collect();
    if resolved.is_empty() {
        return Err(ImageError::Api("无法解析 S3 endpoint 主机名".into()));
    }
    if resolved
        .iter()
        .any(|address| crate::commands::is_blocked_remote_ip(address.ip()))
    {
        return Err(ImageError::Api(
            "已拒绝访问本地/内网 S3 endpoint".into(),
        ));
    }
    let pinned_ip = resolved[0].ip();
    // 将连接钉到刚刚校验过的公网 IP，避免 DNS rebinding 把请求转向内网。
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .resolve(&connect_host, std::net::SocketAddr::new(pinned_ip, port))
        .build()
        .map_err(|error| ImageError::Network(error.to_string()))?;
    let host = match endpoint.port() {
        Some(port) => format!("{endpoint_host}:{port}"),
        None => endpoint_host.clone(),
    };
    let host_is_bucket_subdomain = endpoint_host
        .trim_end_matches('.')
        .starts_with(&format!("{}.", config.bucket.trim().trim_matches('/')));
    let origin = endpoint.origin().ascii_serialization();
    let bucket = config.bucket.trim().trim_matches('/');
    // 正确纳入 bucket：若 endpoint 已含 bucket 前缀则不重复拼接，否则使用 path-style /{bucket}/{key}。
    let (canonical_uri, url) = if host_is_bucket_subdomain {
        let uri = format!("/{encoded_key}");
        (uri.clone(), format!("{origin}{uri}"))
    } else {
        let encoded_bucket = urlencoding::encode(bucket);
        let uri = format!("/{encoded_bucket}/{encoded_key}");
        (uri.clone(), format!("{origin}{uri}"))
    };

    let content_type = get_content_type(&file_name);
    let payload_hash = hex::encode(Sha256::digest(&file_data));

    let canonical_request = build_canonical_request(
        "PUT",
        &canonical_uri,
        &timestamp,
        &config.region,
        &host,
        &content_type,
        &payload_hash,
    );

    let string_to_sign =
        build_string_to_sign(&timestamp, &date, &config.region, &canonical_request);
    let signature = calculate_signature(&config.secret_key, &date, &config.region, &string_to_sign);

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{}/{}/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature={}",
        config.access_key, date, config.region, signature
    );

    let response = client
        .put(&url)
        .header("Host", &host)
        .header("Content-Type", &content_type)
        .header("x-amz-date", &timestamp)
        .header("x-amz-content-sha256", &payload_hash)
        .header("Authorization", authorization)
        .body(file_data)
        .send()
        .await
        .map_err(|e| ImageError::Network(e.to_string()))?;

    if !response.status().is_success() {
        let error_text = response.text().await.unwrap_or_default();
        return Err(ImageError::Api(format!("S3 upload failed: {}", error_text)));
    }

    Ok(url)
}

fn get_content_type(file_name: &str) -> String {
    let ext = Path::new(file_name)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase();

    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        _ => "application/octet-stream",
    }
    .to_string()
}

fn build_canonical_request(
    method: &str,
    uri: &str,
    timestamp: &str,
    _region: &str,
    host: &str,
    _content_type: &str,
    payload_hash: &str,
) -> String {
    let canonical_headers = format!(
        "host:{}\nx-amz-content-sha256:{}\nx-amz-date:{}\n",
        host, payload_hash, timestamp
    );

    let signed_headers = "host;x-amz-content-sha256;x-amz-date";

    format!(
        "{}\n{}\n\n{}\n{}\n{}",
        method, uri, canonical_headers, signed_headers, payload_hash
    )
}

fn build_string_to_sign(
    timestamp: &str,
    date: &str,
    region: &str,
    canonical_request: &str,
) -> String {
    let credential_scope = format!("{}/{}/s3/aws4_request", date, region);
    let request_hash = hex::encode(Sha256::digest(canonical_request.as_bytes()));

    format!(
        "AWS4-HMAC-SHA256\n{}\n{}\n{}",
        timestamp, credential_scope, request_hash
    )
}

fn calculate_signature(secret_key: &str, date: &str, region: &str, string_to_sign: &str) -> String {
    let k_date = hmac_sha256(format!("AWS4{}", secret_key).as_bytes(), date.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hmac_sha256(&k_signing, string_to_sign.as_bytes());

    hex::encode(signature)
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC creation failed");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}
