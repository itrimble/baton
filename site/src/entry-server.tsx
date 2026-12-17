import { renderToString } from 'react-dom/server'
import App from './App'
export { ACCENTS as palette } from './lib/accent'

export function render() {
  return renderToString(<App />)
}
