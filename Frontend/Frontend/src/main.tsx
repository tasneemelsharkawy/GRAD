import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/urbanist/wght.css";
import "./styles/global.css";
import "./styles/theme-light.css";
import "./styles/rtl.css";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { startLanguage } from "./lib/i18n";

// The saved language is loaded first, so an Arabic page never appears in English for a moment.
void startLanguage().finally(() => createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
));
