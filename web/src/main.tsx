import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { engine } from './audio/engine'
import { useStore } from './store'
import { automix, useAuto } from './lib/automix'

// Handy for debugging from the browser console: segue.engine(), segue.store.getState()
Object.assign(window, { segue: { engine, store: useStore, auto: useAuto, automix } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
