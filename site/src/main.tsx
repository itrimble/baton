import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import './main.css'
import App from './App'
import { applyAccent } from './lib/accent'
import site from '../site.json'

applyAccent(site.accent)
const root = document.getElementById('root')!
const application = <StrictMode><App /></StrictMode>
if (root.hasChildNodes()) hydrateRoot(root, application)
else createRoot(root).render(application)
