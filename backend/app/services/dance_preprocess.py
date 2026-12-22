"""音源から「なんとなくダンス」用タイムライン（timeline.json）を作る前処理。

IvyDance（Codex製 dance.mjs）はBPM・サビ窓・口パクを人間が曲毎に手入力していた。
ここでは同じ情報を音源から自動抽出し、フロントの dance.ts が読める共通スキーマへ落とす。
- BPM/オフセット: librosa のビート追跡
- セクション（サビ/静穏）: RMS + spectral flux のエネルギー窓（中央値平滑化、最低6秒）
- 口カーブ: 母音帯域（F1/F2相当）の有声エネルギーを24fpsで正規化
- 笑顔窓: セクション平均エネルギーが曲中最も派手なセクションの85%以上の全セクション
  （曲前半のサビも拾う）。末尾は和声成分が途切れた位置で切る（アウトロ無笑顔）
- 瞬き: 決定的なハッシュ基準（同じ音源→同じ演出）
前処理はアップロード時の一度きり（常駐ループなし）、内容ハッシュでキャッシュする。
"""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

TIMELINE_VERSION = 2
MOUTH_FPS = 24.0
MIN_SECTION_SECONDS = 6.0
ENERGY_LEVELS = (0.26, 0.82, 1.25)
BPM_MIN = 40.0
BPM_MAX = 200.0


@dataclass
class DancePaths:
    tracks_dir: Path

    def track_path(self, track_id: str, suffix: str) -> Path:
        return self.tracks_dir / f"{track_id}{suffix}"

    def timeline_path(self, track_id: str) -> Path:
        return self.tracks_dir / f"{track_id}.json"


def compute_track_id(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:16]


def _median_filter(values: list[float], radius: int) -> list[float]:
    if radius <= 0 or len(values) <= 1:
        return list(values)
    out: list[float] = []
    for i in range(len(values)):
        window = sorted(values[max(0, i - radius) : min(len(values), i + radius + 1)])
        out.append(window[len(window) // 2])
    return out


def _percentile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    pos = (len(ordered) - 1) * q
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return ordered[lo]
    return ordered[lo] * (hi - pos) + ordered[hi] * (pos - lo)


def _normalize(values: list[float]) -> list[float]:
    lo = min(values) if values else 0.0
    hi = max(values) if values else 0.0
    span = hi - lo
    if span <= 1e-9:
        return [0.0] * len(values)
    return [(v - lo) / span for v in values]


def _merge_sections(raw: list[tuple[float, float, int]], min_seconds: float) -> list[tuple[float, float, int]]:
    """6秒未満の断片を隣接へ吸収し、同じレベルの連続窓を結合する。"""
    merged: list[list[float]] = []
    for start, end, level in raw:
        if merged and merged[-1][2] == level:
            merged[-1][1] = end
            continue
        merged.append([start, end, level])
    # 短い窓を隣接（優先: 同じ側の長い窓）へ吸収
    changed = True
    while changed and len(merged) > 1:
        changed = False
        for i, seg in enumerate(merged):
            if seg[1] - seg[0] >= min_seconds:
                continue
            left = merged[i - 1] if i > 0 else None
            right = merged[i + 1] if i + 1 < len(merged) else None
            if left is not None and (right is None or (left[1] - left[0]) >= (right[1] - right[0])):
                left[1] = seg[1]
                merged.pop(i)
            elif right is not None:
                right[0] = seg[0]
                merged.pop(i)
            else:
                break
            changed = True
            break
    # 吸収後にレベル一致した隣接を再度結合
    combined: list[list[float]] = []
    for seg in merged:
        if combined and combined[-1][2] == seg[2]:
            combined[-1][1] = seg[1]
        else:
            combined.append(list(seg))
    return [(s, e, int(lv)) for s, e, lv in combined]


def _combined_curve(rms: list[float], flux: list[float]) -> list[float]:
    """RMSとspectral fluxを中央値平滑化して0.65/0.35で合成した1秒グリッドの派手さ曲線。"""
    rms_n = _median_filter(_normalize(rms), 2)
    flux_n = _median_filter(_normalize(flux), 2)
    return [0.65 * r + 0.35 * f for r, f in zip(rms_n, flux_n)]


def _sections_from_energy(
    seconds: list[float],
    rms: list[float],
    flux: list[float],
    vocal: list[float],
    duration: float | None = None,
) -> list[dict[str, Any]]:
    if len(seconds) < 4:
        return []
    combined = _combined_curve(rms, flux)
    low = _percentile(combined, 0.30)
    high = _percentile(combined, 0.72)
    raw: list[tuple[float, float, int]] = []
    for i in range(len(seconds)):
        value = combined[i]
        level = 0 if value <= low else (1 if value <= high else 2)
        # 無音区間は静穏扱い
        if vocal[i] < 0.12 and rms[i] <= high:
            level = 0
        end = seconds[i + 1] if i + 1 < len(seconds) else seconds[-1] + 1.0
        if raw and raw[-1][2] == level:
            raw[-1] = (raw[-1][0], end, level)
        else:
            raw.append((seconds[i], end, level))
    merged = _merge_sections(raw, MIN_SECTION_SECONDS)
    sections = [
        {"start": round(s, 3), "end": round(e, 3), "energy": ENERGY_LEVELS[lv]}
        for s, e, lv in merged
    ]
    if duration is not None:
        for section in sections:
            section["end"] = min(section["end"], round(duration, 3))
        sections = [s for s in sections if s["end"] - s["start"] >= 0.5]
    return sections


def _mouth_curve(
    y, sr: int, vocal_per_sec: list[float], rms_per_sec: list[float], duration: float
) -> list[float]:
    """母音帯域エネルギーを24fpsの口開度カーブへ変換する。"""
    import librosa

    frame_count = max(1, int(round(duration * MOUTH_FPS)))
    n_fft = 2048
    hop = max(1, int(round(sr / MOUTH_FPS)))
    stft = librosa.stft(y, n_fft=n_fft, hop_length=hop, window="hann")
    freqs = librosa.fft_frequencies(sr=sr, n_fft=n_fft)
    power = (stft.real**2 + stft.imag**2)

    def band_energy(lo: float, hi: float) -> list[float]:
        mask = (freqs >= lo) & (freqs < hi)
        if not mask.any():
            return [0.0] * power.shape[1]
        return power[mask].mean(axis=0).tolist()

    mid = band_energy(350.0, 1400.0)   # F1〜F2 低め（母音の核）
    high = band_energy(1400.0, 2800.0)  # F2〜F3（明瞭さ）
    openness_raw = [m * 0.75 + h * 0.25 for m, h in zip(mid, high)]
    openness_n = _normalize(openness_raw[:frame_count] or [0.0])

    values: list[float] = []
    for i in range(frame_count):
        t = i / MOUTH_FPS
        idx = min(len(vocal_per_sec) - 1, int(t))
        gate = max(0.0, min(1.0, (vocal_per_sec[idx] - 0.15) / 0.45)) if vocal_per_sec else 1.0
        # 絶対音量が小さい音源では相対正規化が口を勝手に開けないよう、dBFSゲートを掛ける。
        rms = rms_per_sec[idx] if rms_per_sec and idx < len(rms_per_sec) else 0.0
        dbfs = 20.0 * math.log10(max(rms, 1e-9))
        loud_gate = max(0.0, min(1.0, (dbfs + 50.0) / 20.0))
        raw_open = openness_n[i] if i < len(openness_n) else 0.0
        values.append(raw_open * gate * loud_gate)
    # 2フレーム移動平均で尖りをならし、閾値未満を閉口へ落とす
    smoothed: list[float] = []
    for i, v in enumerate(values):
        window = values[max(0, i - 1) : min(len(values), i + 2)]
        avg = sum(window) / len(window)
        smoothed.append(avg if avg >= 0.10 else 0.0)
    peak = max(smoothed) if smoothed else 0.0
    if peak > 1e-9:
        smoothed = [min(1.0, v / peak) for v in smoothed]
    return [round(v, 4) for v in smoothed]


def _blink_times(duration: float, seed: int) -> list[float]:
    """内容ハッシュから決定的な瞬き時刻列を作る（同じ音源→同じ演出）。"""
    times: list[float] = []
    state = (seed ^ 0x5BF03635) & 0xFFFFFFFF
    t = 1.5
    while t < duration:
        state = (state * 1664525 + 1013904221) & 0xFFFFFFFF
        interval = 2.6 + (state / 0xFFFFFFFF) * 2.2
        t += interval
        if t < duration:
            times.append(round(t, 3))
    return times


def _happy_windows(
    sections: list[dict[str, Any]],
    seconds: list[float],
    combined: list[float],
    vocal: list[float],
) -> list[dict[str, float]]:
    """セクション平均エネルギーで笑顔窓を選ぶ。

    従来はフレーム全体のパーセンタイルで最上位レベルだけだったため、
    曲後半が派手な曲では前半のサビが選されず、最後の窓が曲終了まで続いた。
    ここでは「曲中最も派手なセクションの85%以上」を窓とし、全サビを拾う。
    末尾は和声成分(vocal代理)が途切れた位置+1.5秒で切る。
    """
    if not sections or not combined:
        return []
    means: list[float] = []
    last_voice: list[float | None] = []
    for s in sections:
        vals = [combined[i] for i, t in enumerate(seconds) if s["start"] <= t < s["end"]]
        voiced = [t for i, t in enumerate(seconds) if s["start"] <= t < s["end"] and vocal[i] >= 0.12]
        means.append(sum(vals) / len(vals) if vals else 0.0)
        last_voice.append(max(voiced) if voiced else None)
    peak = max(means) if means else 0.0
    if peak <= 1e-9:
        return []
    threshold = 0.85 * peak
    windows: list[dict[str, float]] = []
    for s, avg, voice in zip(sections, means, last_voice):
        if avg < threshold or voice is None:
            continue
        end = min(s["end"], voice + 1.5)
        if windows and windows[-1]["end"] >= s["start"] - 0.5:
            windows[-1]["end"] = max(windows[-1]["end"], end)
        else:
            windows.append({"start": s["start"], "end": end})
    return [w for w in windows if w["end"] - w["start"] >= 2.0]


def _fit_bpm(tempo: float, beats: list[float]) -> tuple[float, float]:
    """librosaのBPMを妥当範囲へ収め、半拍/倍拍の取り違えを補正する。"""
    bpm = float(tempo)
    if not math.isfinite(bpm) or bpm <= 0:
        return 120.0, 0.0
    while bpm < BPM_MIN:
        bpm *= 2
    while bpm > BPM_MAX:
        bpm /= 2
    offset = float(beats[0]) if beats else 0.0
    return round(bpm, 3), round(offset, 3)


def preprocess_audio_bytes(data: bytes, max_duration_sec: float) -> dict[str, Any]:
    """音声バイト列から timeline dict を作る。librosa はこの関数内でのみ import する。"""
    import io

    import librosa
    import numpy as np

    y, sr = librosa.load(io.BytesIO(data), sr=22050, mono=True, duration=max_duration_sec)
    if y.size == 0:
        raise ValueError("empty audio")
    duration = float(len(y) / sr)

    tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr)
    beat_times = librosa.frames_to_time(beat_frames, sr=sr).tolist()
    bpm, offset = _fit_bpm(float(np.atleast_1d(tempo)[0]), beat_times)

    # 1秒グリッドの特徴量
    rms_frames = librosa.feature.rms(y=y, frame_length=2048, hop_length=sr // 2)[0]
    onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=sr // 2)
    frame_times = librosa.frames_to_time(np.arange(len(rms_frames)), sr=sr, hop_length=sr // 2)
    seconds: list[float] = []
    rms_per_sec: list[float] = []
    flux_per_sec: list[float] = []
    for i, t in enumerate(frame_times):
        sec = int(round(float(t)))
        if seconds and sec <= int(seconds[-1]):
            rms_per_sec[-1] = max(rms_per_sec[-1], float(rms_frames[i]))
            flux_per_sec[-1] = max(flux_per_sec[-1], float(onset_env[i]))
            continue
        seconds.append(float(sec))
        rms_per_sec.append(float(rms_frames[i]))
        flux_per_sec.append(float(onset_env[i]))

    # 声/打楽分離（HPSS相関）を1秒グリッドで
    y_harm, y_perc = librosa.effects.hpss(y)
    harm_rms = librosa.feature.rms(y=y_harm, frame_length=2048, hop_length=sr // 2)[0]
    perc_rms = librosa.feature.rms(y=y_perc, frame_length=2048, hop_length=sr // 2)[0]
    vocal_per_sec: list[float] = []
    for i in range(len(seconds)):
        h = float(harm_rms[i]) if i < len(harm_rms) else 0.0
        p = float(perc_rms[i]) if i < len(perc_rms) else 0.0
        vocal_per_sec.append(h / (h + p + 1e-9))

    combined = _combined_curve(rms_per_sec, flux_per_sec)
    sections = _sections_from_energy(seconds, rms_per_sec, flux_per_sec, vocal_per_sec, duration)
    if not sections:
        sections = [{"start": 0.0, "end": round(duration, 3), "energy": ENERGY_LEVELS[1]}]

    seed = int.from_bytes(hashlib.sha256(data).digest()[:4], "big")
    mouth = _mouth_curve(y, sr, vocal_per_sec, rms_per_sec, duration)

    return {
        "version": TIMELINE_VERSION,
        "duration": round(duration, 3),
        "bpm": bpm,
        "offset": offset,
        "sections": sections,
        "mouth": {"fps": MOUTH_FPS, "values": mouth},
        "blink": {"times": _blink_times(duration, seed)},
        "happy": {"windows": _happy_windows(sections, seconds, combined, vocal_per_sec)},
    }


def load_cached_timeline(paths: DancePaths, track_id: str) -> dict[str, Any] | None:
    timeline_path = paths.timeline_path(track_id)
    if not timeline_path.is_file():
        return None
    try:
        data = json.loads(timeline_path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None
    if not isinstance(data, dict) or data.get("version") != TIMELINE_VERSION:
        return None
    return data


def preprocess_and_cache(
    paths: DancePaths, track_id: str, suffix: str, data: bytes, max_duration_sec: float
) -> dict[str, Any]:
    """前処理して track 音声と timeline.json をキャッシュへ保存する。"""
    paths.tracks_dir.mkdir(parents=True, exist_ok=True)
    timeline = preprocess_audio_bytes(data, max_duration_sec)
    timeline["source"] = {"track_id": track_id, "suffix": suffix}
    track_path = paths.track_path(track_id, suffix)
    if not track_path.is_file():
        track_path.write_bytes(data)
    timeline_path = paths.timeline_path(track_id)
    timeline_path.write_text(json.dumps(timeline, ensure_ascii=False), encoding="utf-8")
    return timeline
