import { useState } from 'react'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { docs, screenshotsDate } from '../lib/links'
import Video from './Video'

const frames = [
  { key: 'empty-a', label: 'Set the scope', caption: 'An empty-queue fix with one writable file and one read-only test.', text: 'Ask for a change in behavior. Name the files the local coder can edit and the files it can only read.', link: 'empty' },
  { key: 'prefix-a', label: 'Inspect the patch', caption: 'The local model replaces character stripping with an exact prefix check.', text: 'Baton checks that every edit matches the selected source in Git. Your working tree stays untouched during review.', link: 'prefix' },
  { key: 'demo-b', label: 'Check the result', caption: 'Offline demo with scripted replies and four real Python checks.', text: 'Git and syntax checks run by default. You can authorize a test command in a disposable copy. It runs with your permissions, so only use code you trust.', link: '' },
  { key: 'cache-a', label: 'See what ran', caption: 'The cache fix took one local call with 540 input tokens and 72 output tokens.', text: 'Check which model answered and how long it took. Your director can send a finding back. Only an explicit apply command writes the patch.', link: 'cache' },
]
export default function Walkthrough() {
  const [step, setStep] = useState(0)
  const frame = frames[step]
  return <section id="workflow" className="band" aria-labelledby="how">
    <div className="wrap">
      <p className="eyebrow">The handoff</p>
      <h2 id="how">Follow a change from request to review.</h2>
      <div className="tour">
        <div className="chapters" role="group" aria-label="Explore Baton">
          {frames.map((item, n) =>
            <button type="button" key={item.key} onClick={() => setStep(n)} aria-pressed={step === n}
              aria-controls="feature-shot">
              <span>0{n+1}</span><strong>{item.label}</strong><ArrowRight size={18} aria-hidden/>
              {step === n && <span className="explain">{item.text}</span>}
            </button>)}
        </div>
        <figure id="feature-shot" className="shot" aria-live="polite">
          <a href={'./media/' + frame.key + '.webp'} aria-label="Open this screenshot at full size">
            <img src={'./media/' + frame.key + '.webp'} alt={frame.caption} width="1280" height="720" loading="lazy" />
          </a>
          <figcaption><em>{frame.caption} {screenshotsDate}.</em>
            {frame.link ? <a href={'./replay/' + frame.link + '.html'}>Inspect <ArrowUpRight size={14}/></a> :
              <a href="#install">Try it <ArrowRight size={14}/></a>}
          </figcaption>
        </figure>
      </div>
    </div>
  </section>
}

export function Examples() {
  return <section className="band examples" aria-labelledby="cases">
    <div className="wrap pair">
      <header>
        <p className="eyebrow">Example prompts</p>
        <h2 id="cases">Give the coder a concrete job.</h2>
        <blockquote>“Format elapsed time as hours, minutes and seconds. Keep the hour count past midnight.”</blockquote>
        <blockquote>“Keep the first occurrence of each tag. Preserve the original order and case.”</blockquote>
        <a className="text-link" href={docs + 'prompts.md'}>More prompts and use cases <ArrowUpRight size={16}/></a>
      </header>
      <Video clip={{ src: './media/reel', label: 'Baton walkthrough, 43 seconds',
        caption: 'Five recorded fixes and the scripted demo. ' + screenshotsDate + '.' }}/>
    </div>
  </section>
}
