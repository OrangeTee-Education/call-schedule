import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import PracticeBar from './components/PracticeBar.jsx'
import './styles.css'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {import.meta.env.VITE_PRACTICE && <PracticeBar />}
    <App />
  </React.StrictMode>,
)
