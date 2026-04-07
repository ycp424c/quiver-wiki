import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom'
import IngestConsole from './pages/IngestConsole'
import LintReport from './pages/LintReport'
import QueryChat from './pages/QueryChat'
import WikiBrowser from './pages/WikiBrowser'

function App() {
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `block rounded-lg px-3 py-2 text-sm transition ${
      isActive ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
    }`

  return (
    <BrowserRouter>
      <div className="flex h-screen bg-slate-100 text-slate-900">
        <nav className="flex w-56 flex-col border-r border-slate-200 bg-white px-4 py-5">
          <div className="mb-6 px-3">
            <p className="text-xs uppercase tracking-[0.24em] text-slate-400">Knowledge Base</p>
            <h1 className="mt-2 text-xl font-semibold">Quiver Wiki</h1>
          </div>
          <div className="flex flex-col gap-1">
            <NavLink to="/" end className={linkClass}>
              Wiki 浏览
            </NavLink>
            <NavLink to="/query" className={linkClass}>
              查询
            </NavLink>
            <NavLink to="/ingest" className={linkClass}>
              Ingest
            </NavLink>
            <NavLink to="/lint" className={linkClass}>
              质检
            </NavLink>
          </div>
        </nav>
        <main className="min-w-0 flex-1 overflow-hidden">
          <Routes>
            <Route path="/" element={<WikiBrowser />} />
            <Route path="/query" element={<QueryChat />} />
            <Route path="/ingest" element={<IngestConsole />} />
            <Route path="/lint" element={<LintReport />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  )
}

export default App
