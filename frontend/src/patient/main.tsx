import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles/base.css";
import "./patient.css";
import { PatientApp } from "./PatientApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode><PatientApp /></StrictMode>,
);
