# modal/serve_qwen.py — Zero-idle-cost Modal vLLM OpenAI-compatible server for 4ndr0hands
import os
import subprocess
import modal

APP_NAME = "4ndr0hands-qwen"
MODEL_ID = "Qwen/Qwen2.5-Coder-7B-Instruct"
VLLM_PORT = 8000
HF_CACHE_DIR = "/root/.cache/huggingface"

image = (
    modal.Image.from_registry("nvidia/cuda:12.9.0-devel-ubuntu22.04", add_python="3.13")
    .entrypoint([])
    .uv_pip_install("vllm==0.13.0", "huggingface-hub==0.36.0")
    .env({
        "HF_XET_HIGH_PERFORMANCE": "1",
        "HF_HOME": HF_CACHE_DIR,
    })
)

hf_cache_vol = modal.Volume.from_name("4ndr0hands-hf-cache", create_if_missing=True)
vllm_secret = modal.Secret.from_name("4ndr0hands-vllm-secret")

app = modal.App(APP_NAME)


@app.function(
    image=image,
    gpu="L4",
    scaledown_window=180,
    timeout=600,
    volumes={HF_CACHE_DIR: hf_cache_vol},
    secrets=[vllm_secret],
)
@modal.concurrent(max_inputs=8)
@modal.web_server(port=VLLM_PORT, startup_timeout=600)
def serve():
    api_key = os.environ.get("VLLM_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError(
            "VLLM_API_KEY is missing from modal secret '4ndr0hands-vllm-secret'. "
            "Refusing to expose an unauthenticated GPU endpoint."
        )

    cmd = [
        "vllm",
        "serve",
        MODEL_ID,
        "--host", "0.0.0.0",
        "--port", str(VLLM_PORT),
        "--max-model-len", "8192",
        "--enforce-eager",
        "--uvicorn-log-level", "warning",
    ]
    child_env = {**os.environ, "VLLM_API_KEY": api_key}
    subprocess.Popen(cmd, env=child_env)
