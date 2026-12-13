import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Studio } from './Studio.js';

const style = document.createElement('style');
style.textContent = `
  * { box-sizing: border-box; }
  html, body, #root { margin: 0; height: 100%; background: #09090b; }
  body { font-family: ui-sans-serif, system-ui, sans-serif; }
  button {
    background: #18181b; color: #e4e4e7; border: 1px solid #3f3f46; border-radius: 6px;
    padding: 5px 10px; font-size: 12px; cursor: pointer;
  }
  button:hover:not(:disabled) { background: #27272a; border-color: #52525b; }
  button:disabled { opacity: .4; cursor: not-allowed; }
  input, select {
    background: #18181b; color: #e4e4e7; border: 1px solid #3f3f46; border-radius: 5px;
    padding: 4px 7px; font-size: 12px;
  }
  .panel-title {
    font-size: 11px; text-transform: uppercase; letter-spacing: .07em;
    color: #71717a; margin: 0 0 7px;
  }
  .react-flow__attribution { display: none; }
`;
document.head.appendChild(style);

const root = createRoot(document.getElementById('root')!);
root.render(
  <ReactFlowProvider>
    <Studio />
  </ReactFlowProvider>,
);
