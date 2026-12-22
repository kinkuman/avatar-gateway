"""ブラウザ表示設定を検証し、共有既定値JSONとして安全に読み書きします。"""

from .messages import UiMessageError, message_ref

import json
import math
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import uuid4

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, ValidationError, field_validator, model_validator


from .locales import LANGUAGE_PATTERN


BACKGROUND_FILE_SUFFIXES = frozenset({".jpg", ".jpeg", ".png", ".webp"})
BACKGROUND_MODEL_SUFFIXES = frozenset({".gltf", ".glb"})
BACKGROUND_SUFFIXES = BACKGROUND_FILE_SUFFIXES | BACKGROUND_MODEL_SUFFIXES


class UiSettingsError(UiMessageError):
    """設定ファイルの破損や保存失敗を、APIで扱える一つの例外へまとめます。"""


class UiVector3(BaseModel):
    """カメラ位置を異常値から守り、Three.jsへ渡せる三次元座標に限定します。"""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    x: float = Field(ge=-100, le=100)
    y: float = Field(ge=-100, le=100)
    z: float = Field(ge=-100, le=100)


class UiCameraSettings(BaseModel):
    """OrbitControlsの視点を再現するため、カメラ位置と注視点を一組で保持します。"""

    model_config = ConfigDict(extra="forbid")

    position: UiVector3
    target: UiVector3

    @model_validator(mode="after")
    def validate_distance(self) -> "UiCameraSettings":
        """視点と注視点の一致や極端な距離を拒否し、操作不能なカメラを保存しません。"""
        dx = self.position.x - self.target.x
        dy = self.position.y - self.target.y
        dz = self.position.z - self.target.z
        distance_squared = dx * dx + dy * dy + dz * dz
        if not 0.05 ** 2 <= distance_squared <= 50 ** 2:
            raise ValueError("camera distance must be between 0.05 and 50")
        return self


class UiBackgroundPosition(BaseModel):
    """部屋を画面の外へ飛ばさない範囲で、足元からの移動量を保持します。"""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    x: float = Field(ge=-5, le=5)
    y: float = Field(ge=-5, le=5)
    z: float = Field(ge=-5, le=5)


def _read_background_position(value: object) -> UiBackgroundPosition:
    """位置の省略は原点とし、一部だけの座標は不完全な移動として拒否します。"""
    if value is None:
        return UiBackgroundPosition(x=0, y=0, z=0)
    return UiBackgroundPosition.model_validate(value)


class UiBackgroundSettings(BaseModel):
    """壁紙画像か、背景ディレクトリ内のglTF部屋を公開設定として保持します。"""

    model_config = ConfigDict(extra="forbid")

    file: str | None = None
    fit: Literal["cover", "contain"] = "cover"
    position: Annotated[UiBackgroundPosition, BeforeValidator(_read_background_position)] = Field(
        default_factory=lambda: UiBackgroundPosition(x=0, y=0, z=0)
    )
    scale: float = Field(default=1, gt=0, le=5)
    yaw: float = Field(default=0, ge=-math.pi, le=math.pi)

    @field_validator("file")
    @classmethod
    def validate_file(cls, value: str | None) -> str | None:
        """静的公開範囲を背景ディレクトリ直下、または一階層下のglTFに限定します。"""
        if value is None:
            return None
        if not value or len(value) > 255 or "\\" in value or value.startswith("/") or ".." in value.split("/"):
            raise ValueError("background file must stay inside the backgrounds directory")
        parts = value.split("/")
        if len(parts) == 1:
            suffix = Path(value).suffix.lower()
            if suffix in BACKGROUND_FILE_SUFFIXES or suffix in BACKGROUND_MODEL_SUFFIXES:
                return value
            raise ValueError("background file must be an image, glTF, or GLB")
        if len(parts) != 2 or not parts[0] or not parts[1]:
            raise ValueError("background model must be one directory and a glTF file")
        if Path(parts[1]).suffix.lower() not in BACKGROUND_MODEL_SUFFIXES:
            raise ValueError("background model must be glTF or GLB")
        return value


class UiTouchRegions(BaseModel):
    """標準7部位とモデル固有の耳を、個別に無効化できる設定として保持します。"""

    model_config = ConfigDict(extra="forbid")

    head: bool = True
    ear: bool = False
    tail: bool = False
    chest: bool = True
    hips: bool = True
    groin: bool = True
    thigh: bool = True
    hand: bool = True
    foot: bool = True


class UiTouchHitboxOffset(BaseModel):
    """判定がモデルから大きく離れない範囲の、ボーンローカル座標を保持します。"""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    x: float = Field(ge=-2, le=2)
    y: float = Field(ge=-2, le=2)
    z: float = Field(ge=-2, le=2)


class UiTouchHitboxScale(BaseModel):
    """操作不能な反転や極端な巨大化を避けた、判定メッシュの倍率を保持します。"""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    x: float = Field(ge=0.1, le=5)
    y: float = Field(ge=0.1, le=5)
    z: float = Field(ge=0.1, le=5)


class UiTouchHitboxTransform(BaseModel):
    """一つの判定メッシュについて、既定値から置き換える位置と寸法を保持します。"""

    model_config = ConfigDict(extra="forbid")

    offset: UiTouchHitboxOffset
    scale: UiTouchHitboxScale


UiTouchHitboxProfile = dict[
    Literal[
        "head",
        "leftEar",
        "rightEar",
        "tail",
        "chest",
        "hips",
        "groin",
        "leftThigh",
        "rightThigh",
        "leftHand",
        "rightHand",
        "leftFoot",
        "rightFoot",
    ],
    UiTouchHitboxTransform,
]


class UiTouchInteractionSettings(BaseModel):
    """ふれあい入力の提供範囲と、送信しない調整機能を設定します。"""

    model_config = ConfigDict(extra="forbid")

    extended_regions_enabled: bool = False
    enabled: bool = True
    debug_hitboxes: bool = False
    edit_hitboxes: bool = False
    recoil_test_enabled: bool = False
    hitbox_profiles: dict[str, UiTouchHitboxProfile] = Field(default_factory=dict)
    regions: UiTouchRegions = Field(default_factory=UiTouchRegions)

    @field_validator("hitbox_profiles")
    @classmethod
    def validate_hitbox_profile_names(
        cls,
        value: dict[str, UiTouchHitboxProfile],
    ) -> dict[str, UiTouchHitboxProfile]:
        """任意パスを設定キーへ持ち込まず、VRMファイル名だけをモデル識別子にします。"""
        if any(not name or len(name) > 255 or "/" in name or "\\" in name for name in value):
            raise ValueError("hitbox profile keys must be VRM filenames")
        return value


class UiVoiceInputSettings(BaseModel):
    """ブラウザVADの発話終了時間と、環境音に合わせる音量しきい値を保持します。"""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    silence_ms: int = Field(default=800, ge=600, le=2_000)
    speech_threshold: float = Field(default=0.02, ge=0.005, le=0.1)


class UiSettings(BaseModel):
    """サーバー既定値とブラウザ上書きで共有する、公開可能なUI設定だけを定義します。"""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    schema_version: Literal[1] = 1
    # 旧い設定ファイルにも、追加言語にも同じ保存経路を使います。
    language: str = Field(default="ja", pattern=LANGUAGE_PATTERN, max_length=64)
    cast_off_enabled: bool = False
    show_motion_controls: bool = False
    show_camera_help: bool = True
    speech_volume: float = Field(default=1, ge=0, le=1)
    approval_prompt: str = Field(default="承認をお願いします", max_length=80)
    camera: UiCameraSettings | None = None
    background: UiBackgroundSettings = Field(default_factory=UiBackgroundSettings)
    touch_interaction: UiTouchInteractionSettings = Field(default_factory=UiTouchInteractionSettings)
    voice_input: UiVoiceInputSettings = Field(default_factory=UiVoiceInputSettings)

    @field_validator("approval_prompt")
    @classmethod
    def normalize_approval_prompt(cls, value: str) -> str:
        """設定画面の読み上げ文を一文へ整え、空文字は読み上げなしとして保存します。"""
        from app.models import _normalize_approval_prompt

        return _normalize_approval_prompt(value)


def _background_entry(relative_file: str, url_prefix: str) -> dict[str, str]:
    """ファイル名と公開URLを、画像か3D部屋かが分かる一つの選択肢にします。"""
    kind = "model" if Path(relative_file).suffix.lower() in BACKGROUND_MODEL_SUFFIXES else "image"
    quoted = "/".join(quote(part, safe="") for part in relative_file.split("/"))
    return {"file": relative_file, "url": f"{url_prefix}/{quoted}", "kind": kind}


def _background_files(directory: Path, url_prefix: str) -> dict[str, dict[str, str]]:
    """一つの資産ディレクトリを検査し、画像、直下のGLB、一階層下のglTF部屋を公開情報へ変換します。"""
    try:
        if not directory.is_dir():
            return {}
        entries: dict[str, dict[str, str]] = {}
        for path in directory.iterdir():
            if path.name.startswith("."):
                continue
            if path.is_file() and path.suffix.lower() in BACKGROUND_SUFFIXES:
                entries[path.name] = _background_entry(path.name, url_prefix)
                continue
            if not path.is_dir():
                continue
            models = [
                child for child in path.iterdir()
                if child.is_file()
                and not child.name.startswith(".")
                and child.suffix.lower() in BACKGROUND_MODEL_SUFFIXES
            ]
            if len(models) != 1:
                continue
            relative = f"{path.name}/{models[0].name}"
            entries[relative] = _background_entry(relative, url_prefix)
    except OSError as exc:
        # 壁紙一覧の読み込み失敗を通知します
        raise UiSettingsError(message_key='gateway.settings.backgroundsReadFailed', message_params={'detail': message_ref(exc.message_key, exc.message_params) if isinstance(exc, UiMessageError) and exc.message_key else str(exc)}) from exc
    return entries


def list_backgrounds(bundled_directory: Path, local_directory: Path) -> list[dict[str, str]]:
    """同梱壁紙へローカル版を重ね、同名差し替えを一つの選択肢として返します。"""
    backgrounds = _background_files(bundled_directory, "/assets/backgrounds")
    backgrounds.update(_background_files(local_directory, "/local-assets/backgrounds"))
    return sorted(backgrounds.values(), key=lambda item: item["file"].casefold())


class UiSettingsStore:
    """一つのui.jsonを正本として読み込み、破損しない原子的置換で更新します。"""

    def __init__(self, path: Path) -> None:
        self.path = path

    def load(self) -> UiSettings:
        """初期値の欠落を黙って補わず、管理者が直せる場所付きエラーへ変換します。"""
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            return UiSettings.model_validate(raw)
        except (OSError, json.JSONDecodeError, ValidationError) as exc:
            # UI設定の読み込み失敗を通知します
            raise UiSettingsError(message_key='gateway.settings.readFailed', message_params={'detail': message_ref(exc.message_key, exc.message_params) if isinstance(exc, UiMessageError) and exc.message_key else str(exc)}) from exc

    def save(self, value: UiSettings) -> UiSettings:
        """検証済み設定を一時ファイルへ完成させてから置換し、途中書き込みを残しません。"""
        temporary_path = self.path.with_name(f".{self.path.name}.{uuid4().hex}.tmp")
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temporary_path.write_text(
                json.dumps(value.model_dump(mode="json"), ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            temporary_path.replace(self.path)
        except OSError as exc:
            try:
                temporary_path.unlink(missing_ok=True)
            except OSError:
                pass
            # UI設定の保存失敗を通知します
            raise UiSettingsError(message_key='gateway.settings.saveFailed', message_params={'detail': message_ref(exc.message_key, exc.message_params) if isinstance(exc, UiMessageError) and exc.message_key else str(exc)}) from exc
        return value
