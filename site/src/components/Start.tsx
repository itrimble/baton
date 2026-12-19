import { useState } from 'react'
import { ArrowUpRight, Download } from 'lucide-react'
import { Commands } from './Commands'
import { docs, repo } from '../lib/links'

const install = [
  { label: 'Single file', code: 'python3 baton.pyz demo --dashboard', prefix: 'python3 baton.pyz',
    note: <>Download the file, then open a terminal in your download folder. <a href="./baton.pyz.sha256" download>SHA-256 checksum</a></> },
  { label: 'uv', code: 'uv tool install git+' + repo + '.git\nbaton demo --dashboard', prefix: 'baton',
    note: <>Use uv to install the command in its own environment.</> },
  { label: 'pipx', code: 'pipx install git+' + repo + '.git\nbaton demo --dashboard', prefix: 'baton',
    note: <>Install the command with pipx, then run the example.</> },
  { label: 'Git', code: 'git clone ' + repo + '.git\ncd baton\npython3 -I scripts/try.py demo --dashboard',
    prefix: 'python3 -I scripts/try.py', note: <>Run straight from the checkout. The example uses its own temporary repository.</> },
]

const providers = [
  ['harness', 'My own assistant', ''], ['openai', 'OpenAI', 'OPENAI_API_KEY'],
  ['anthropic', 'Anthropic', 'ANTHROPIC_API_KEY'], ['gemini', 'Gemini', 'GEMINI_API_KEY'],
  ['deepseek', 'DeepSeek', 'DEEPSEEK_API_KEY'], ['compatible', 'Compatible API', 'BATON_CLOUD_KEY'],
]

const servers = [
  ['ollama', 'Ollama', 'http://127.0.0.1:11434/v1'], ['lmstudio', 'LM Studio', 'http://127.0.0.1:1234/v1'],
  ['llamacpp', 'llama.cpp', 'http://127.0.0.1:8080/v1'], ['other', 'Other local API', 'Your loopback URL with /v1'],
]

export default function Start() {
  const [method, setMethod] = useState(0)
  const [cloud, setCloud] = useState(0)
  const [local, setLocal] = useState(0)
  const pkg = install[method]
  const [, name, env] = providers[cloud]
  const [, server, endpoint] = servers[local]
  return <section className="band" id="install" aria-labelledby="installation">
    <div className="wrap pair">
      <header>
        <p className="eyebrow">Get started</p>
        <h2 id="installation">Run it once.<br/>Then pick your models.</h2>
        <p>The offline demo fixes a divide-by-zero bug in a throwaway Git repository. The replies are scripted. The patch and four Python assertions are real.</p>
        <a href={docs + 'getting-started.md'} className="text-link">Read the setup guide <ArrowUpRight size={16}/></a>
        <figure className="shot practice">
          <a href="./replay/clock.html" aria-label="Open the duration formatting review">
            <img src="./media/clock-b.webp" width="1280" height="720" loading="lazy"
              alt="The patch that preserves the hour count beyond midnight"/>
          </a>
          <figcaption><em>Qwen4 fixes elapsed time past midnight. December 17, 2026.</em></figcaption>
        </figure>
      </header>
      <div className="setup">
        <h3>Try the demo</h3>
        <div className="options" role="group" aria-label="Install method">
          {install.map(({label}, i) => <button key={label} aria-pressed={method === i}
            onClick={() => setMethod(i)}>{label}</button>)}
        </div>
        {method === 0 && (
          <p>
            <a className="download" href="./baton.pyz" download><Download size={18} aria-hidden/> Download baton.pyz</a>{' '}
            <a className="text-link" href={repo + '/releases/latest'}>Download standalone binaries (macOS / Linux / Windows) <ArrowUpRight size={16}/></a>
          </p>
        )}
        <p>{pkg.note}</p>
        <Commands value={pkg.code} label="demo commands"/>
        <h3>Connect your pair</h3>
        <div className="picks">
          <label><span>01 / Director</span>
            <select value={cloud} onChange={e => setCloud(Number(e.target.value))}>
              {providers.map(([id,label],i) => <option key={id} value={i}>{label}</option>)}
            </select>
          </label>
          <label><span>02 / Local coder</span>
            <select value={local} onChange={e => setLocal(Number(e.target.value))}>
              {servers.map(([id,label],i) => <option key={id} value={i}>{label}</option>)}
            </select>
          </label>
        </div>
        <p aria-live="polite">{env ? <>Pick <b>{name}</b> during setup. Enter the model ID and the variable name <code>{env}</code>. Keep the key in your shell. {cloud === 5 && 'Use your provider’s HTTPS base URL.'}</> :
          <>Choose <b>Existing assistant</b> to direct work from your current harness. Give it the instructions printed by the agent command.</>}</p>
        <p>Start <b>{server}</b>, confirm <code>{endpoint}</code> and pick a model from the list.</p>
        <Commands value={[pkg.prefix + ' init', pkg.prefix + ' doctor', ...(!env ? [pkg.prefix + ' agent'] : [])].join('\n')} label="setup commands"/>
        <p className="fine">This page previews the prompts. It never collects keys or saves these settings.</p>
        <details className="practice-commands"><summary>Try your first real handoff</summary>
          <p>From outside a Git project, create a fresh practice repository. The command prints your next step. {method === 3 && 'Run this from the checkout created above.'}</p>
          <Commands value={(method === 3 ? 'cd ..\npython3 -I baton/scripts/try.py' : pkg.prefix) + ' example baton-sample'} label="practice project command"/>
          <p>{env ? 'API mode sends the task, paths, patch and check summaries only when you add --share-diff. Your provider may bill you.' : 'Your assistant can review the patch using the guide. You approve the change and run the separate apply command.'}</p>
        </details>
      </div>
    </div>
  </section>
}
