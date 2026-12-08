import { Image } from 'lucide-react';
import type { ViewerPlugin } from '../../types/plugin';
import { ImageViewer } from './ImageViewer';
import { ImageToolbar } from './ImageToolbar';
import { IMAGE_EXTENSIONS } from './utils';

export const imagePlugin: ViewerPlugin = {
  id: 'image',
  name: 'Image',
  extensions: [...IMAGE_EXTENSIONS],
  icon: Image,
  supportsEditing: true,
  component: ImageViewer,
  headerActions: ImageToolbar,
};
