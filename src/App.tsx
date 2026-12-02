import { Link, NavLink, Route, Routes } from 'react-router-dom';
import RecipeList from './pages/RecipeList.tsx';
import RecipeEditor from './pages/RecipeEditor.tsx';
import SessionList from './pages/SessionList.tsx';
import NewSession from './pages/NewSession.tsx';
import SessionScreen from './pages/SessionScreen.tsx';
import BackupPage from './pages/BackupPage.tsx';
import AccountPage from './pages/AccountPage.tsx';
import UpdatePrompt from './components/UpdatePrompt.tsx';
import InstallButton from './components/InstallButton.tsx';

export default function App() {
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">Bread log</Link>
        <nav>
          <NavLink to="/" end>Recipes</NavLink>
          <NavLink to="/sessions">Bakes</NavLink>
          <NavLink to="/backup">Backup</NavLink>
          <NavLink to="/account">Account</NavLink>
        </nav>
        <InstallButton />
      </header>
      <main>
        <Routes>
          <Route path="/" element={<RecipeList />} />
          <Route path="/recipes/new" element={<RecipeEditor />} />
          <Route path="/recipes/:id" element={<RecipeEditor />} />
          <Route path="/sessions" element={<SessionList />} />
          <Route path="/sessions/new" element={<NewSession />} />
          <Route path="/sessions/:id" element={<SessionScreen />} />
          <Route path="/backup" element={<BackupPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="*" element={<p>Page not found. <Link to="/">Back to recipes</Link></p>} />
        </Routes>
      </main>
      <UpdatePrompt />
    </div>
  );
}
