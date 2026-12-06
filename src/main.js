import './styles/main.css';
import { startRouter } from './app/router.js';

const root = document.getElementById('app');
const {page} = startRouter();

if (page === 'admin') {
  const {mountAdmin} = await import('./features/admin/admin.js');
  mountAdmin(root);
} else if (page === 'history') {
  const {mountProjectHistory} = await import('./features/projects/library.js');
  mountProjectHistory(root);
} else {
  const {mountWorkbench} = await import('./app/workbench.js');
  mountWorkbench(root);
}
