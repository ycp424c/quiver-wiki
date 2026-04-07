import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom'

function App() {
  return (
    <BrowserRouter>
      <div className="flex h-screen bg-gray-50">
        <nav className="w-48 bg-white border-r p-4 flex flex-col gap-2">
          <h1 className="text-lg font-bold mb-4">Quiver Wiki</h1>
          <NavLink to="/" className={({ isActive }) => isActive ? 'font-bold text-blue-600' : 'text-gray-700'}>Wiki</NavLink>
          <NavLink to="/query" className={({ isActive }) => isActive ? 'font-bold text-blue-600' : 'text-gray-700'}>Query</NavLink>
          <NavLink to="/ingest" className={({ isActive }) => isActive ? 'font-bold text-blue-600' : 'text-gray-700'}>Ingest</NavLink>
          <NavLink to="/lint" className={({ isActive }) => isActive ? 'font-bold text-blue-600' : 'text-gray-700'}>Lint</NavLink>
        </nav>
        <main className="flex-1 p-6 overflow-auto">
          <Routes>
            <Route path="/" element={<div>Wiki Browser — coming soon</div>} />
            <Route path="/query" element={<div>Query — coming soon</div>} />
            <Route path="/ingest" element={<div>Ingest — coming soon</div>} />
            <Route path="/lint" element={<div>Lint — coming soon</div>} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  )
}

export default App
