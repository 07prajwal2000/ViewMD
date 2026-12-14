import { pluginRegistry } from './registry';
import { markdownPlugin } from './markdown';
import { pdfPlugin } from './pdf';
import { imagePlugin } from './image';
import { csvPlugin } from './csv';
import { plaintextPlugin } from './plaintext';
import { presentationPlugin } from './presentation';

export function initializePlugins(): void {
  // Register Presentation plugin for .mdp, .deck
  pluginRegistry.register(presentationPlugin);

  // Register Markdown plugin for .md, .markdown, etc.
  pluginRegistry.register(markdownPlugin);

  // Register PDF plugin for .pdf
  pluginRegistry.register(pdfPlugin);

  // Register Image plugin for .png, .jpg, .svg, .webp, etc.
  pluginRegistry.register(imagePlugin);

  // Register CSV plugin for .csv
  pluginRegistry.register(csvPlugin);

  // Register Plaintext plugin as default fallback for all other files
  pluginRegistry.register(plaintextPlugin, true);
}

export { pluginRegistry };

