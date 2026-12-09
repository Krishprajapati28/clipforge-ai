import { Clapperboard, Gamepad2, Radio, Sparkles, Tv } from 'lucide-react'

export const CATEGORIES = [
  {
    id: 'movies',
    name: 'Movies',
    icon: Clapperboard,
    tagline: 'Cinematic scenes, action set-pieces and key dialogue',
    detects: ['Action sequences', 'Scene transitions', 'Key dialogue', 'Score peaks'],
    from: '#ff8a3d', to: '#ff3d77',
  },
  {
    id: 'web-series',
    name: 'Web Series',
    icon: Tv,
    tagline: 'Episode recaps, story beats and character moments',
    detects: ['Dialogue-heavy scenes', 'Cliffhangers', 'Story beats', 'Reactions'],
    from: '#a259ff', to: '#ff3df2',
  },
  {
    id: 'cartoons',
    name: 'Cartoons & Animation',
    icon: Sparkles,
    tagline: 'Fast cuts, gags and colourful high-energy sequences',
    detects: ['Rapid scene cuts', 'Visual gags', 'Motion bursts', 'Sound effects'],
    from: '#ffd23d', to: '#ff6b3d',
  },
  {
    id: 'gaming',
    name: 'Gaming Videos',
    icon: Gamepad2,
    tagline: 'Clutch plays, fights and hype moments from gameplay',
    detects: ['Combat & kills', 'Audio spikes', 'Fast motion', 'Hype reactions'],
    from: '#3dff9a', to: '#3dd8ff',
  },
  {
    id: 'streaming',
    name: 'Streaming Videos',
    icon: Radio,
    tagline: 'Livestream VODs, podcasts and talk-show highlights',
    detects: ['Streamer reactions', 'Loud moments', 'Conversation', 'Laughter'],
    from: '#6d5dff', to: '#3d9bff',
  },
]

export const byId = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]))

export const DURATIONS = [
  { id: 'short', label: '1–10 min', min: 60, max: 600, hint: 'Shorts, reels & quick highlights' },
  { id: 'medium', label: '10–20 min', min: 600, max: 1200, hint: 'Full scenes & segments' },
  { id: 'long', label: '20–30 min', min: 1200, max: 1800, hint: 'Episodes & long-form parts' },
]
