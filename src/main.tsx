import React from 'react'
import ReactDOM from 'react-dom/client'
import { AuthGuard } from 'lemma-sdk/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lemmaClient } from './lemma-client'
import App from './App'
import './styles.css'

const queryClient = new QueryClient()

const root = document.getElementById('root')

if (!root) {
  throw new Error('Root element #root not found in index.html')
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthGuard client={lemmaClient} loadingFallback={<div className="loading-container">Loading Echo...</div>}>
        <App />
      </AuthGuard>
    </QueryClientProvider>
  </React.StrictMode>
)

