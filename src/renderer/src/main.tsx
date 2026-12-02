import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import './theme.css'

const container = document.getElementById('root')
if (!container) throw new Error('#root non trovato')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
