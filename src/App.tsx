import { Link, Route, Routes } from 'react-router-dom';
import RecipeList from './pages/RecipeList.tsx';
import RecipeEditor from './pages/RecipeEditor.tsx';

export default function App() {
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">Bread log</Link>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<RecipeList />} />
          <Route path="/recipes/new" element={<RecipeEditor />} />
          <Route path="/recipes/:id" element={<RecipeEditor />} />
          <Route path="*" element={<p>Page not found. <Link to="/">Back to recipes</Link></p>} />
        </Routes>
      </main>
    </div>
  );
}
