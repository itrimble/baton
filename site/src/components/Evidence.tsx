import { ArrowUpRight } from 'lucide-react'
import trials from '../../../docs/results/local-trials.json'
import { docs } from '../lib/links'

const captions: Record<string, string> = {
  empty: 'An empty queue', pages: 'A partial last page', tags: 'Tag order', prefix: 'Exact prefixes',
  overlap: 'Touching intervals', cache: 'Cached false values', runs: 'Repeated characters', clock: 'Hours past midnight',
}
const rows = trials.results
const times = rows.map(row => row.local_call_ms).sort((a,b) => a-b)
const median = (times[(times.length - 1) >> 1] + times[times.length >> 1]) / 2000
const checks = rows.reduce((sum, item) => sum + item.visible_checks, 0)
const extra = rows.reduce((sum, item) => sum + item.extra_checks, 0)
const first = rows.filter(item => item.first_reply && item.after === 'pass').length

export default function Evidence() {
  return <section className="band" id="results" aria-labelledby="tested">
    <div className="wrap pair">
      <header>
        <p className="eyebrow">Field notes / 17 Dec 2026</p>
        <h2 id="tested">Eight bugs.<br/>Every diff is here.</h2>
        <p>I gave {trials.model} eight small, single-file Python bugs through a private adapter. Codex directed the work. The first reply passed in {first} of {rows.length} cases.</p>
        <p>Every example failed before the fix. The patches passed {checks} visible checks and {extra} more that I wrote after the replies. I ran these separately from the checks in the replay.</p>
        <p>The median local call took <b>{median.toFixed(3)} seconds</b>. That leaves out planning, tests and review. These tiny examples can’t predict how often a larger project will need a second pass.</p>
        <a className="text-link" href={docs + 'results/README.md'}>Method, limits and raw results <ArrowUpRight size={16}/></a>
      </header>
      <div>
        <table>
          <caption className="sr-only">Open a recorded review. Local model times in seconds.</caption>
          <thead><tr><th scope="col">Python task</th><th scope="col">Checks</th><th scope="col">Local call</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.case}>
            <th scope="row"><a href={'./replay/' + row.case + '.html'}>{captions[row.case]} <ArrowUpRight size={15} aria-hidden/></a></th>
            <td>{row.visible_checks} + {row.extra_checks}</td>
            <td>{(row.local_call_ms/1000).toFixed(3)} s</td>
          </tr>)}</tbody>
        </table>
        <p className="fine">Choose a task to open the review. Checks are shown as original + additional.</p>
      </div>
    </div>
  </section>
}
