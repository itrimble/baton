import { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'

export function Commands({ value, label }: { value: string, label: string }) {
  const [status, setStatus] = useState('')
  const output = useRef<HTMLElement>(null)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus('Copied')
    } catch {
      const selection = window.getSelection()
      if (output.current && selection) {
        selection.selectAllChildren(output.current)
        setStatus('Selected. Copy with your keyboard.')
      } else setStatus('Select and copy the command.')
    }
    window.setTimeout(() => setStatus(''), 2400)
  }

  return <div className="commands">
    <pre><code ref={output}>{value}</code></pre>
    <button type="button" onClick={copy} aria-label={'Copy ' + label} title="Copy">
      {status === 'Copied' ? <Check size={17} /> : <Copy size={17} />}
    </button>
    <span role="status">{status}</span>
  </div>
}
