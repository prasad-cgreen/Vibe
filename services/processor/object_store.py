from __future__ import annotations

import base64
import hashlib
import os
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5


class ObjectStore:
    """S3-compatible object storage with a persistent local-volume fallback."""

    def __init__(self, local_root: Path) -> None:
        self.local_root = local_root
        self.bucket = os.getenv("S3_BUCKET", "").strip()
        self.endpoint = os.getenv("S3_ENDPOINT_URL", "").strip() or None
        self.region = os.getenv("AWS_REGION", "").strip() or None

    def put(self, category: str, filename: str, content: bytes) -> str:
        clean_name = Path(filename).name
        digest = hashlib.sha256(content).hexdigest()
        asset_id = str(uuid5(NAMESPACE_URL, f"agent-analyser:{category}:{clean_name}:{digest}"))
        if self.bucket:
            client = self._s3_client()
            client.put_object(
                Bucket=self.bucket,
                Key=f"{category}/{asset_id}",
                Body=content,
                Metadata={"filename-b64": base64.urlsafe_b64encode(clean_name.encode("utf-8")).decode("ascii")},
                ServerSideEncryption=os.getenv("S3_SERVER_SIDE_ENCRYPTION", "AES256"),
            )
            return asset_id

        folder = self.local_root / category
        folder.mkdir(parents=True, exist_ok=True)
        suffix = Path(clean_name).suffix.lower()
        content_path = folder / f"{asset_id}{suffix}"
        name_path = folder / f"{asset_id}.name"
        if content_path.exists():
            if content_path.read_bytes() != content:
                raise RuntimeError(f"Local object ID collision for {clean_name}.")
        else:
            content_path.write_bytes(content)
        if not name_path.exists():
            name_path.write_text(clean_name, encoding="utf-8")
        return asset_id

    def get(self, category: str, asset_id: str) -> tuple[str, bytes]:
        if self.bucket:
            response = self._s3_client().get_object(Bucket=self.bucket, Key=f"{category}/{asset_id}")
            encoded_name = response.get("Metadata", {}).get("filename-b64", "")
            filename = base64.urlsafe_b64decode(encoded_name.encode("ascii")).decode("utf-8") if encoded_name else asset_id
            return filename, response["Body"].read()

        folder = self.local_root / category
        candidates = [path for path in folder.glob(f"{asset_id}.*") if path.suffix != ".name"]
        if len(candidates) != 1:
            raise FileNotFoundError(asset_id)
        filename_path = folder / f"{asset_id}.name"
        filename = filename_path.read_text(encoding="utf-8") if filename_path.exists() else candidates[0].name
        return filename, candidates[0].read_bytes()

    def _s3_client(self):
        try:
            import boto3
        except ImportError as exc:
            raise RuntimeError("Install boto3 to use the configured S3 object store.") from exc
        return boto3.client("s3", endpoint_url=self.endpoint, region_name=self.region)
