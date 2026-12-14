use super::ImageError;
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PicGoConfig {
    pub server_url: String,
    pub use_cli: bool,
    pub cli_path: Option<String>,
}

pub async fn upload(file_path: &str, config: PicGoConfig) -> Result<String, ImageError> {
    if config.use_cli {
        upload_via_cli(file_path, &config).await
    } else {
        upload_via_server(file_path, &config).await
    }
}

async fn upload_via_server(file_path: &str, config: &PicGoConfig) -> Result<String, ImageError> {
    let mut endpoint = reqwest::Url::parse(config.server_url.trim())
        .map_err(|error| ImageError::Api(format!("PicGo 服务地址无效：{error}")))?;
    if !matches!(endpoint.scheme(), "http" | "https") {
        return Err(ImageError::Api(
            "PicGo 服务地址必须使用 http 或 https".into(),
        ));
    }
    if !endpoint.username().is_empty() || endpoint.password().is_some() {
        return Err(ImageError::Api(
            "PicGo 服务地址不能包含用户名或密码".into(),
        ));
    }
    if endpoint.query().is_some() || endpoint.fragment().is_some() {
        return Err(ImageError::Api(
            "PicGo 服务地址不能包含查询参数或片段".into(),
        ));
    }
    let host = endpoint
        .host_str()
        .ok_or_else(|| ImageError::Api("PicGo 服务地址缺少主机名".into()))?;
    let is_loopback = host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .map(|address| address.is_loopback())
            .unwrap_or(false);
    if !is_loopback {
        return Err(ImageError::Api(
            "PicGo 服务地址必须是本机回环地址（例如 http://127.0.0.1:36677）".into(),
        ));
    }
    // PicGo 服务在本机运行；不跟随重定向，避免配置的本机地址被当作跳板。
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| ImageError::Network(error.to_string()))?;

    #[derive(serde::Serialize)]
    struct PicGoRequest {
        list: Vec<String>,
    }

    let request_body = PicGoRequest {
        list: vec![file_path.to_string()],
    };

    endpoint.set_path("/upload");
    let url = endpoint;

    let response = client
        .post(url.as_str())
        .json(&request_body)
        .send()
        .await
        .map_err(|e| ImageError::Network(e.to_string()))?;

    if !response.status().is_success() {
        return Err(ImageError::Api(format!(
            "PicGo server error: {}",
            response.status()
        )));
    }

    #[derive(Deserialize)]
    struct PicGoResponse {
        success: bool,
        #[serde(default)]
        result: Vec<String>,
        #[serde(default)]
        message: Option<String>,
    }

    let result: PicGoResponse = response
        .json()
        .await
        .map_err(|e| ImageError::Parse(e.to_string()))?;

    if !result.success {
        return Err(ImageError::Api(
            result
                .message
                .unwrap_or_else(|| "PicGo upload failed".into()),
        ));
    }

    result
        .result
        .first()
        .cloned()
        .ok_or_else(|| ImageError::Api("No URL returned from PicGo".into()))
}

async fn upload_via_cli(file_path: &str, config: &PicGoConfig) -> Result<String, ImageError> {
    let cli_path = config
        .cli_path
        .as_ref()
        .ok_or_else(|| ImageError::Api("PicGo CLI path not configured".into()))?;

    let mut command = tokio::process::Command::new(cli_path);
    command
        .arg("upload")
        .arg("--")
        .arg(file_path)
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW：避免导出期间弹出控制台黑窗。
        command.creation_flags(0x0800_0000);
    }
    let output = tokio::time::timeout(Duration::from_secs(120), command.output())
        .await
        .map_err(|_| ImageError::Api("PicGo CLI 执行超时（120 秒）".into()))?
        .map_err(ImageError::Io)?;

    if !output.status.success() {
        return Err(ImageError::Api(format!(
            "PicGo CLI failed: {}",
            String::from_utf8_lossy(&output.stderr)
        )));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_picgo_output(&stdout)
}

fn parse_picgo_output(output: &str) -> Result<String, ImageError> {
    for line in output.lines() {
        if line.starts_with("http://") || line.starts_with("https://") {
            return Ok(line.trim().to_string());
        }
    }
    Err(ImageError::Parse("No URL found in PicGo output".into()))
}
