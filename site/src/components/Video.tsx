import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react'

export interface Clip {
  src: string
  label: string
  caption: string
}

// The two encodings share a poster. A manual play is the only way to start
// the long tour, or any video when the visitor asks to limit motion or data.
export default function Video({ clip, loop = false, withAudio = false }: { clip: Clip, loop?: boolean, withAudio?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [ended, setEnded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [muted, setMuted] = useState(!withAudio)
  const choice = useRef<boolean | null>(null)

  useEffect(() => {
    const v = ref.current
    if (!v) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const connection = (navigator as Navigator & { connection?: {saveData?: boolean} }).connection
    let visible = false
    const sync = () => {
      const allowed = choice.current ?? (loop && !motion.matches && !connection?.saveData)
      if (visible && allowed && !document.hidden) void v.play().catch(() => {})
      else v.pause()
    }
    const vis = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= .45
      sync()
    }, { threshold: [0, .45] })
    const change = () => { choice.current = null; sync() }
    vis.observe(v)
    motion.addEventListener('change', change)
    document.addEventListener('visibilitychange', sync)
    return () => {
      vis.disconnect()
      motion.removeEventListener('change', change)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [loop])

  function toggle() {
    const v = ref.current
    if (!v) return
    choice.current = v.paused
    if (v.paused) {
      if (withAudio && muted) {
        v.muted = false
        setMuted(false)
      }
      void v.play().catch(() => {})
      return
    }
    v.pause()
  }

  function toggleMute() {
    const v = ref.current
    if (!v) return
    v.muted = !v.muted
    setMuted(v.muted)
  }

  const action = playing ? 'Pause' : ended ? 'Replay' : 'Play'
  const Icon = playing ? Pause : ended ? RotateCcw : Play
  return (
    <figure className="film">
      <div className="screen">
        <video ref={ref} muted={muted} loop={loop} playsInline preload="none" poster={clip.src + '-poster.webp'}
          width="1280" height="720" aria-label={clip.label} onClick={toggle}
          onPlay={() => { setPlaying(true); setEnded(false) }} onPause={() => setPlaying(false)}
          onEnded={() => { setEnded(true); choice.current = false }}
          onError={() => setFailed(true)}>
          <source src={clip.src + '.webm'} type="video/webm"/>
          <source src={clip.src + '.mp4'} type="video/mp4"/>
        </video>
      </div>
      <figcaption>
        {failed ? <a href={clip.src + '.mp4'}>Open video</a> :
          <span className="film-actions">
            <button type="button" className="film-button" onClick={toggle} aria-label={action + ' ' + clip.label}>
              <Icon size={14} fill="currentColor" aria-hidden/>{action}
            </button>
            {withAudio && (
              <button type="button" className="film-button" onClick={toggleMute} aria-label={(muted ? 'Unmute ' : 'Mute ') + clip.label}>
                {muted ? <VolumeX size={14} aria-hidden/> : <Volume2 size={14} aria-hidden/>}
                {muted ? 'Unmute' : 'Sound on'}
              </button>
            )}
          </span>}
        <em>{clip.caption}</em>
      </figcaption>
    </figure>
  )
}
