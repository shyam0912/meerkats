import { BrowserRouter, Routes, Route } from "react-router-dom";

import Home from "../pages/Home/Home";
import ClassSelection from "../pages/ClassSelection/ClassSelection";
import SubjectSelection from "../pages/SubjectSelection/SubjectSelection";
import Workspace from "../pages/Workspace/Workspace";
import { lazy, Suspense } from 'react';
const Catalog = lazy(() => import('../pages/Catalog/Catalog'));
const LabEntry = import.meta.env.DEV ? lazy(() => import('../labs/LabEntry')) : null;

function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        {LabEntry && <Route path="/dev/chemistry-lab" element={<Suspense fallback={<main role="status">Opening laboratory…</main>}><LabEntry /></Suspense>} />}
        <Route path="/" element={<Home />} />
        <Route path="/classes" element={<ClassSelection />} />
        <Route path="/catalog" element={<Suspense fallback={<main role="status">Loading catalog…</main>}><Catalog /></Suspense>} />
        <Route path="/subjects" element={<SubjectSelection />} />
        <Route path="/workspace" element={<Workspace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default AppRoutes;
