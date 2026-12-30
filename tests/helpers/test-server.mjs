/**
 * Sobe o Gaveta real numa "casa" temporária com uma pasta Downloads cheia de arquivos (de
 * verdade, no disco). Imprime HOME= e PORT=. A configuração fica num arquivo dentro da casa.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOrganizerServer } from '../../server/app.js';
import { createOrganizer } from '../../server/organizer.js';

const home = mkdtempSync(join(tmpdir(), 'gaveta-casa-'));
const downloads = join(home, 'Downloads');
mkdirSync(join(downloads, 'Imagens'), { recursive: true });
for (const [name, content] of [
  ['foto-ferias.jpg', 'jpg'],
  ['Imagens/foto-ferias.jpg', 'outra'],
  ['boleto-dezembro.pdf', 'pdf'],
  ['boleto-dezembro-copia.pdf', 'pdf'],
  ['planilha-gastos.xlsx', 'xlsx'],
  ['instalador.exe', 'exe'],
  ['LEIAME', 'txt'],
  ['filme.mp4.crdownload', 'parcial'],
]) writeFileSync(join(downloads, name), content);
mkdirSync(join(home, 'Documents'));

const organizer = createOrganizer({ configFile: join(home, '.gaveta.json'), home });
const server = createOrganizerServer({ organizer, home });
server.listen(0, '127.0.0.1', () => console.log(`HOME=${home}\nPORT=${server.address().port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
