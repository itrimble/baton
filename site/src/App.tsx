import { ArrowDown, ArrowUpRight, Check, Cloud, Code2, Github, SquareTerminal } from 'lucide-react'
import site from '../site.json'
import Video from './components/Video'
import Walkthrough, { Examples } from './components/Walkthrough'
import Start from './components/Start'
import Evidence from './components/Evidence'
import { docs, repo, screenshotsDate } from './lib/links'

function Brand() {
  return <a className="brand" href="#top" aria-label="Baton home">
    <img src="./icons/mark.svg" alt="" width="48" height="48" />
    <img src="./icons/wordmark.svg" alt="Baton" width="130" height="25" />
  </a>
}

function CTA() {
  return <a className="cta" href="#install">Get Baton <ArrowDown size={19} aria-hidden /></a>
}

function Hero() {
  return <section className="hero" aria-labelledby="intro">
    <div className="wrap hero-inner">
      <div className="pitch">
        <p className="eyebrow"><span className="signal" aria-hidden/> Agent coding harness</p>
        <h1 id="intro">Cloud AI <span>directs.</span><br/>Local AI <span>codes.</span></h1>
        <p>Let your cloud assistant plan and review. A model on your machine writes the patch. You decide what lands.</p>
        <div className="action"><CTA/><span>Free <b>·</b> MIT licensed</span></div>
        <p className="requires">macOS, Linux &amp; Windows <b>/</b> Single-file TUI or Python CLI <b>/</b> Git</p>
      </div>
      <div className="spotlight">
        <div className="route">
          <span><Cloud size={18} aria-hidden/> Codex</span>
          <i aria-hidden><b/></i>
          <span><SquareTerminal size={18} aria-hidden/> Qwen4 35B-A3B</span>
        </div>
        <Video loop clip={{src: './media/loop', label: 'the cache fix replay',
          caption: 'One real cache fix, replayed. ' + screenshotsDate + '.'}}/>
        <a className="replay" href="./replay/cache.html">Open the interactive review <ArrowUpRight aria-hidden size={16}/></a>
      </div>
    </div>
  </section>
}

const TUI_GALLERY = [
  {
    file: 'tui-live-run',
    featured: true,
    title: 'Live Handoff in Action — "Santa Raider" (Three.js 60fps)',
    alt: 'Baton dual-pane TUI actively running the Santa Claus Tomb Raider Three.js prompt with Cloud Orchestrator, Local Coder at 107 t/s, and 6 active tasks',
    caption: 'Real run: cli/mcode plans a 6-task Three.js Santa Claus action game while halogen-qwen4-35b-a3b scaffolds on strix1 at 107 t/s.',
  },
  {
    file: 'tui-workspace',
    featured: false,
    title: 'Dual-Pane Baton Workspace',
    alt: 'Baton dual-pane TUI showing the animated pipeline, Cloud Orchestrator and Local Coder panes, and shared state drawer',
    caption: 'Split panes for Cloud Orchestrator + Local Coder, animated 4-stage relay pipeline, and live telemetry strip.',
  },
  {
    file: 'tui-slash',
    featured: false,
    title: 'Instant / Slash Autocomplete',
    alt: 'Baton TUI showing the bulleted slash-command autocomplete popup with one-line explainers',
    caption: 'Type / to surface bulleted slash commands with live prefix filtering and one-line explainers.',
  },
  {
    file: 'tui-subs',
    featured: false,
    title: 'Subscription CLI & OAuth Hub (/subs)',
    alt: 'Baton Subscriptions dialog showing signed-in Claude Code, Codex, and MiniMax CLIs alongside OAuth providers',
    caption: 'Use existing Claude, Codex, MiniMax, ChatGPT, Google AI, or Copilot subscriptions with zero extra API keys.',
  },
  {
    file: 'tui-stats',
    featured: false,
    title: 'Live Cluster & Token Telemetry (/stats)',
    alt: 'Baton Live Telemetry dialog showing host, project folder, eval speed, KV cache, and Strix GPU VRAM',
    caption: 'Real-time eval t/s, prefill, TTFT, binary KV pool (0/512k), model context (384k), quant, and GPU VRAM.',
  },
  {
    file: 'tui-import',
    featured: false,
    title: 'Global Skills & Settings Importer (/import)',
    alt: 'Baton Import dialog showing discovered skill directories, plugins, and non-secret harness defaults',
    caption: 'One-click symlink import for skills and plugins plus safe non-secret harness settings sync.',
  },
  {
    file: 'tui-home',
    featured: false,
    title: 'Animated Startup Pipeline (Classic Home)',
    alt: 'Baton startup view with ASCII logo and animated 4-stage BATON PIPELINE',
    caption: 'Wide 124-column startup composer framed beneath the live animated PLAN → CODE → TEST → REVIEW pipeline.',
  },
] as const

function TuiShowcaseBand() {
  return <section className="band tui-showcase" id="tui-showcase" aria-labelledby="showcase-heading">
    <div className="wrap">
      <div className="pair showcase-head">
        <header>
          <p className="eyebrow">30-second showcase</p>
          <h2 id="showcase-heading">See the dual-pane<br/>TUI in action.</h2>
          <p>
            Follow the 4-stage relay from Cloud Orchestrator to Local GPU Coder with rendered Markdown,
            collapsible panes (<code>/collapse</code>, <code>Alt+1/2</code>), Tailscale &amp; remote machine switching
            (<code>/machines</code>), enriched GPU/KV telemetry (<code>/stats</code>), <code>/copy</code>, and
            stash-backed <code>/revert</code> — scored to an upbeat swing jazz bed and crisp tactile audio cues.
          </p>
        </header>
        <div>
          <Video withAudio clip={{
            src: './media/showcase',
            label: 'the 30-second Baton TUI showcase with jazz soundtrack',
            caption: '30-second animated tour with upbeat swing jazz soundtrack & sound effects. ' + screenshotsDate + '.',
          }}/>
        </div>
      </div>

      <div className="tui-gallery" aria-label="Baton TUI Screenshots">
        {TUI_GALLERY.map((shot) => (
          <figure key={shot.file} className={shot.featured ? 'shot tui-card featured' : 'shot tui-card'}>
            <a href={'./media/' + shot.file + '.webp'}>
              <img src={'./media/' + shot.file + '.webp'} alt={shot.alt} width="1440" height="924" loading="lazy"/>
            </a>
            <figcaption>
              <strong>{shot.title}</strong>
              <span>{shot.caption}</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  </section>
}

const questions = [
  ['Can I use the assistant I already have?', <>Yes. Choose the existing assistant option in <code>baton init</code>. Copy <code>baton agent</code> into the harness instructions. The assistant calls the CLI and reads structured results. You can also run the commands yourself. The guide can’t restrict tools your host provides independently. <a href={docs + 'harnesses.md'}>Read the harness guide.</a></>],
  ['What can I connect?', <>Choose OpenAI, Anthropic, Gemini, DeepSeek or another Chat Completions API over HTTPS. Local generation uses a Chat Completions endpoint on loopback, such as Ollama, LM Studio or llama.cpp. You supply the models. We test API formats with fixtures. A provider’s live model may respond differently.</>],
  ['What leaves my machine?', <>In API mode, <code>--share-diff</code> permits the request, criteria, paths, patch and check summaries to go to the director. Diffs include code. Raw check logs stay out of the cloud API request. Your existing assistant follows its own data policy. Check that your loopback server really runs locally.</>],
  ['Can it run arbitrary commands?', <>Baton accepts edits from the local model, never shell commands. By default it checks Git and supported syntax. Running a test requires your own command and <code>--trust-checks</code>. A disposable copy is no security boundary. Use a sandbox if you don’t trust the repository or the generated code.</>],
  ['Does anything cost money?', <>The software is free under the MIT license. You provide the hardware and cover any provider fees. There’s no account or checkout here. The demo needs no key, model download or network connection.</>],
  ['How do I update or turn it off?', <>Download the current file again or repeat your installer’s upgrade command. From the repository root, <code>baton off</code> blocks new handoffs, revisions and application in that folder. <code>baton on</code> enables them. Other tools and work already running keep their own permissions.</>],
] as const

function App() {
  return <div id="top">
    <a href="#intro" className="skip">Skip to content</a>
    <header className="topbar">
      <div className="wrap">
        <Brand/>
        <nav aria-label="Main">
          <a href="#workflow">How it works</a><a href="#install">Install</a><a href="#results">Results</a>
          <a href={site.guideHref}>Docs <ArrowUpRight size={14} aria-hidden/></a>
        </nav>
        <a className="github" href={repo}><Github size={19} aria-hidden/> GitHub</a>
      </div>
    </header>
    <main>
      <Hero/>
      <div className="assurances">
        <div className="wrap">
          <span><Cloud aria-hidden/> Bring your own assistant</span>
          <span><Code2 aria-hidden/> Local model writes every edit</span>
          <span><Check aria-hidden/> Apply only after review</span>
        </div>
      </div>
      <TuiShowcaseBand/>
      <Walkthrough/>
      <Start/>
      <Examples/>
      <Evidence/>
      <section className="band faq" id="questions" aria-labelledby="faq">
        <div className="wrap pair">
          <header>
            <p className="eyebrow">Before you run it</p>
            <h2 id="faq">Keys, costs<br/>and control.</h2>
            <a className="text-link" href={repo + '/blob/main/SECURITY.md'}>Read the safety notes <ArrowUpRight size={16}/></a>
          </header>
          <div>{questions.map(([title, answer]) =>
            <details key={title}><summary>{title}</summary><p>{answer}</p></details>)}</div>
        </div>
      </section>
      <div className="closing">
        <div className="wrap">
          <div><img width="88" height="88" src="./icons/mark.svg" alt=""/>
            <div><h2>Start with one small fix.</h2><p>Try the offline demo. No API key required.</p></div></div>
          <CTA/>
        </div>
      </div>
    </main>
    <footer>
      <div className="wrap">
        <Brand/>
        <nav aria-label="Footer">
          <a href={repo + '/blob/main/LICENSE'}>MIT license</a>
          <a href={repo + '/issues'}>Issues</a>
          <a href="mailto:iantrimble@remnantsecurity.com">Contact</a>
        </nav>
        <span>© 2026 <a href={site.companyUrl}>{site.company}</a></span>
      </div>
    </footer>
  </div>
}

export default App
