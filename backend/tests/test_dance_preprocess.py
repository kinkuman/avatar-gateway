"""ダンス前処理（timeline生成）とAPIエンドポイントを外部音源なしで検証する。"""

import io
import json
import math
from dataclasses import replace

import numpy as np
import pytest
import soundfile as sf
from fastapi import HTTPException

from app import main as main_module
from app.services import dance_preprocess as dance_service


def _synthetic_wav(seconds: float, bpm: float, *, vocal: bool = True) -> bytes:
    """指定BPMのキックとハム音（vocal時は母音風バンド）を含む合成音源を作る。"""
    sr = 22050
    total = int(seconds * sr)
    t = np.arange(total) / sr
    signal = 0.05 * np.sin(2 * math.pi * 110.0 * t)
    period = 60.0 / bpm
    beat = 0.25
    while beat < seconds:
        start = int(beat * sr)
        width = int(0.006 * sr)
        rng = np.random.default_rng(int(beat * 1000))
        signal[start : start + width] += 0.7 * rng.uniform(-1, 1)
        beat += period
    if vocal:
        # あ行風のF1/F2バンドをビート毎に鳴らし、口カーブの材料を与える。
        for formant in (700.0, 1800.0):
            beat = 0.25
            while beat < seconds:
                start = int(beat * sr)
                width = int(0.28 * sr)
                seg = np.sin(2 * math.pi * formant * t[start : start + width])
                envelope = np.hanning(len(seg))
                signal[start : start + width] += 0.25 * seg * envelope
                beat += period
    buffer = io.BytesIO()
    sf.write(buffer, signal, sr, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


def test_sections_merge_short_fragments() -> None:
    raw = [(0.0, 10.0, 1), (10.0, 13.0, 2), (13.0, 20.0, 1)]
    merged = dance_service._merge_sections(raw, 6.0)
    assert all(end - start >= 6.0 or i == 0 or i == len(merged) - 1 for i, (start, end, _) in enumerate(merged))
    assert merged[0][0] == 0.0
    assert merged[-1][1] == 20.0


def test_sections_levels_use_energy_table() -> None:
    seconds = [float(i) for i in range(40)]
    rms = [1.0 if i < 20 else 0.2 for i in range(40)]
    flux = [0.9 if i < 20 else 0.1 for i in range(40)]
    vocal = [0.9] * 40
    sections = dance_service._sections_from_energy(seconds, rms, flux, vocal)
    assert len(sections) >= 2
    for section in sections:
        assert section["energy"] in dance_service.ENERGY_LEVELS
    assert sections[0]["start"] == 0.0
    assert sections[-1]["end"] == pytest.approx(40.0)


def test_preprocess_detects_bpm_and_shape() -> None:
    data = _synthetic_wav(12.0, 120.0)
    timeline = dance_service.preprocess_audio_bytes(data, max_duration_sec=600)
    assert timeline["version"] == dance_service.TIMELINE_VERSION
    assert timeline["bpm"] == pytest.approx(120.0, abs=6.0)
    assert 0.0 <= timeline["offset"] < 1.0
    assert timeline["duration"] == pytest.approx(12.0, abs=0.2)
    frame_count = int(round(timeline["duration"] * dance_service.MOUTH_FPS))
    assert len(timeline["mouth"]["values"]) == frame_count
    assert all(0.0 <= v <= 1.0 for v in timeline["mouth"]["values"])
    assert any(v > 0.3 for v in timeline["mouth"]["values"])
    assert timeline["sections"][0]["start"] == 0.0
    assert timeline["sections"][-1]["end"] == pytest.approx(timeline["duration"], abs=0.5)


def test_preprocess_sections_cover_full_song() -> None:
    """30秒超の曲でセクションが曲全体を覆うことを確認する（frames_to_timeのhop不一致回帰）。"""
    loud_first = _synthetic_wav(16.0, 120.0)
    quiet_second = _synthetic_wav(16.0, 120.0, vocal=False)
    sr = 22050
    a, _ = sf.read(io.BytesIO(loud_first))
    b, _ = sf.read(io.BytesIO(quiet_second))
    b = 0.25 * b
    buffer = io.BytesIO()
    sf.write(buffer, np.concatenate([a, b]), sr, format="WAV", subtype="PCM_16")
    timeline = dance_service.preprocess_audio_bytes(buffer.getvalue(), max_duration_sec=600)
    assert timeline["duration"] == pytest.approx(32.0, abs=0.5)
    sections = timeline["sections"]
    assert sections[0]["start"] == 0.0
    assert sections[-1]["end"] == pytest.approx(timeline["duration"], abs=0.5)
    assert len(sections) >= 2
    loud_high = [s for s in sections if s["start"] < 8.0 and s["energy"] >= dance_service.ENERGY_LEVELS[1]]
    quiet_low = [s for s in sections if s["end"] > 24.0 and s["energy"] <= dance_service.ENERGY_LEVELS[0]]
    assert loud_high and quiet_low


def _synthetic_samples(seconds: float, bpm: float, *, vocal: bool = True) -> "np.ndarray":
    """_synthetic_wavの生サンプル版(連結用)。"""
    a, _ = sf.read(io.BytesIO(_synthetic_wav(seconds, bpm, vocal=vocal)))
    return a


def test_happy_windows_cover_first_chorus_and_stop_at_outro() -> None:
    """v2回帰: 後半が派手な曲でも前半サビを窓に含め、静かなアウトロへ窓を伸ばさない。"""
    chorus1 = 0.92 * _synthetic_samples(12.0, 120.0)
    verse = 0.2 * _synthetic_samples(12.0, 120.0, vocal=False)
    chorus2 = 1.0 * _synthetic_samples(12.0, 120.0)
    outro = 0.05 * _synthetic_samples(6.0, 120.0, vocal=False)
    sr = 22050
    parts = np.concatenate([chorus1, verse, chorus2, outro])
    buffer = io.BytesIO()
    sf.write(buffer, parts, sr, format="WAV", subtype="PCM_16")
    timeline = dance_service.preprocess_audio_bytes(buffer.getvalue(), max_duration_sec=600)
    windows = timeline["happy"]["windows"]
    assert windows, "笑顔窓が1つもない"
    # 前半サビ(0〜12秒)をカバーする窓がある(v1の全体パーセンタイル選別では落ちた)
    assert any(w["start"] < 1.0 and w["end"] > 10.0 for w in windows)
    # アウトロへ窓が伸びきらない(曲終了手前で止まる)
    assert all(w["end"] < timeline["duration"] - 2.0 for w in windows)


def test_preprocess_silence_has_closed_mouth() -> None:
    sr = 22050
    signal = 0.0005 * np.sin(2 * math.pi * 440.0 * np.arange(sr * 6) / sr)
    buffer = io.BytesIO()
    sf.write(buffer, signal, sr, format="WAV", subtype="PCM_16")
    timeline = dance_service.preprocess_audio_bytes(buffer.getvalue(), max_duration_sec=600)
    assert max(timeline["mouth"]["values"]) < 0.2
    assert timeline["happy"]["windows"] == []


def test_cache_roundtrip_and_version_guard(tmp_path) -> None:
    paths = dance_service.DancePaths(tmp_path / "tracks")
    data = _synthetic_wav(6.0, 100.0, vocal=False)
    track_id = dance_service.compute_track_id(data)
    timeline = dance_service.preprocess_and_cache(paths, track_id, ".wav", data, 600)
    assert paths.track_path(track_id, ".wav").is_file()
    assert paths.timeline_path(track_id).is_file()
    loaded = dance_service.load_cached_timeline(paths, track_id)
    assert loaded == timeline
    paths.timeline_path(track_id).write_text(json.dumps({"version": 99}), encoding="utf-8")
    assert dance_service.load_cached_timeline(paths, track_id) is None


def _client():
    import httpx

    transport = httpx.ASGITransport(app=main_module.app)
    # LAN_MODE有効時のTrustedHostMiddlewareを通すため、許可リスト内のHostで叩く(test_ui_settingsと同じ流儀)。
    return httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1")


@pytest.mark.asyncio
async def test_dance_endpoints_preprocess_cache_and_serve(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(main_module, "settings", replace(main_module.settings, dance_dir=tmp_path))
    data = _synthetic_wav(6.0, 115.0)
    async with _client() as client:
        first = await client.post(
            "/api/dance/preprocess",
            files={"file": ("song.wav", data, "audio/wav")},
        )
        assert first.status_code == 200
        body = first.json()
        assert body["cached"] is False
        track_id = body["track_id"]
        assert body["audio_url"] == f"/api/dance/tracks/{track_id}"
        assert body["bpm"] == pytest.approx(115.0, abs=8.0)

        again = await client.post(
            "/api/dance/preprocess",
            files={"file": ("song.wav", data, "audio/wav")},
        )
        assert again.status_code == 200
        assert again.json()["cached"] is True

        audio = await client.get(f"/api/dance/tracks/{track_id}")
        assert audio.status_code == 200
        assert audio.headers["content-type"] == "audio/wav"
        assert audio.content == data

        timeline = await client.get(f"/api/dance/timelines/{track_id}")
        assert timeline.status_code == 200
        assert timeline.json()["duration"] == pytest.approx(6.0, abs=0.2)


@pytest.mark.asyncio
async def test_dance_endpoints_reject_bad_input(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(main_module, "settings", replace(main_module.settings, dance_dir=tmp_path))
    async with _client() as client:
        wrong_ext = await client.post(
            "/api/dance/preprocess",
            files={"file": ("notes.txt", b"x" * 4096, "text/plain")},
        )
        assert wrong_ext.status_code == 415
        tiny = await client.post(
            "/api/dance/preprocess",
            files={"file": ("tiny.wav", b"x" * 100, "audio/wav")},
        )
        assert tiny.status_code == 422
        missing = await client.get("/api/dance/tracks/deadbeefdeadbeef")
        assert missing.status_code == 404
        traversal = await client.get("/api/dance/tracks/..%2f..%2fsecret")
        assert traversal.status_code == 404


def test_preprocess_timeout_setting_exists() -> None:
    assert main_module.settings.dance_preprocess_timeout_sec > 0
    assert main_module.settings.dance_max_upload_bytes >= 1024
