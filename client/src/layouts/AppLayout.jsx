import { useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Navbar } from "./Navbar";
import { TrainingAssistant } from "../components/TrainingAssistant";

export function AppLayout() {
  const [open, setOpen] = useState(false);

  return (
    <div className="min-h-screen min-w-0 overflow-x-hidden bg-park-bg">
      <Sidebar open={open} onClose={() => setOpen(false)} />
      {open ? <button className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setOpen(false)} type="button" aria-label="Cerrar menu" /> : null}
      <div className="min-w-0 overflow-x-hidden lg:pl-72">
        <Navbar onMenu={() => setOpen(true)} />
        <main className="min-w-0 overflow-x-hidden p-4 lg:p-6">
          <TrainingAssistant />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
