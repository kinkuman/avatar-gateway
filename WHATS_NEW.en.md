# What's New in Avatar Gateway

[日本語](WHATS_NEW.md) · [Back to README](README.en.md)

## Improved Idle Animations

Your avatar now moves more naturally while idle. Even between conversations, you can enjoy the little gestures your avatar makes to pass the time.

- Added 12 gestures, including rolling the shoulders, stretching the neck, taking a deep breath, and glancing sideways.
- Your avatar naturally shifts between six resting poses, such as slouching slightly or bending one elbow.
- Gestures can be combined, with variations in timing and intensity to make movements feel less repetitive.
- Your avatar gently shifts weight from side to side while keeping both feet planted on the ground.
- Subtle movements of the eyes, eyelids, and lips bring more life to your avatar's face.

No additional setup is needed. Just display your avatar as usual and watch for a while.

## Parallax View

Try looking through the screen as if it were a window. Your webcam tracks your face, and the view shifts as you move your head from side to side, up and down, or closer to and farther from the screen.

1. Open `Face and gaze detection` in Settings.
2. Turn on both `Follow face position` and `Parallax view from face position`. Allow camera access when your browser asks. You can skip face registration.
3. Watch the avatar as you slowly move your head from side to side. With a [3D background](#3d-backgrounds), notice how nearby furniture moves across your view of the far wall.

To zoom manually again, turn off `Parallax view from face position`. Leave `Follow face position` on if you want the avatar to keep looking at you.

## 3D Backgrounds

![Avatar in a 3D room](docs/images/3dwallpaper.png)

Avatar Gateway includes five rooms modeled in 3D. You can use them even with parallax turned off.

1. Open `Background` in Settings.
2. Under `Image`, choose one of the files below. Each room also has a flat image with the same name, so look for the `.glb` extension.
   - `cozy-streaming-room.glb` — a cozy streaming room
   - `japanese-tatami-room.glb` — a Japanese room with tatami mats
   - `classic-library-room.glb` — a classic library with bookshelves and warm lighting
   - `cyber-neon-room.glb` — a near-future room lit by blue-purple neon
   - `fantasy-sky-room.glb` — a room floating in the sky
3. Adjust `Height` until the floor lines up with the avatar's feet. Use `Side` and `Depth` to position the room, then `Size` and `Rotation` to scale and turn it.

To use your own GLB file, copy it into `local-assets/backgrounds/` in the project folder. Select `Reload image list`, then choose the file under `Image`. You can leave the backend running.

## Dance

![Avatar dancing with playback controls](docs/images/dance.png)

The avatar dances to the beat and changes its moves as the music builds or quiets down. You don't need to choreograph each song.

1. Drag one music file from your computer onto the avatar area in your browser.
2. While the track is being analyzed, you'll see `Preparing… just a moment` in the lower left.
3. When you see `Track ready`, select `Play`. Drag the slider to jump to any point in the song.
4. Select `Stop` to stop the dance or `Remove track` to close the controls.

You can use MP3, WAV, M4A, OGG, FLAC, and AAC files. The default limits are 50 MiB and 10 minutes per track.

Avatar Gateway sends the file to its backend for analysis. The server saves the audio and analysis results in `runtime/dance/tracks/` for reuse. Selecting `Remove track` leaves those files on the server.
