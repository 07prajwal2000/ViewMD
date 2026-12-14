import { Table2 } from 'lucide-react';
import type { ViewerPlugin } from '../../types/plugin';
import { CsvViewer } from './CsvViewer';
import { CsvToolbar } from './CsvToolbar';
import { CSV_EXTENSIONS } from './utils';

export const csvPlugin: ViewerPlugin = {
  id: 'csv',
  name: 'CSV',
  extensions: [...CSV_EXTENSIONS],
  icon: Table2,
  supportsEditing: true,
  component: CsvViewer,
  headerActions: CsvToolbar,
};
