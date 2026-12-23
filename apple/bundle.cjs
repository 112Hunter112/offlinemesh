// Run from the repository root. Build a single offline document without loading host scripts.
const fs = require('node:fs');
const {buildSync} = require('esbuild');
const script = buildSync({
  entryPoints:['apple/client.js'], bundle:true, write:false, format:'iife',
  target:'safari16', minify:true, legalComments:'inline'
}).outputFiles[0].text;
const html = fs.readFileSync('uiserver/src/main/resources/web/index.html','utf8')
  .replace('Keep this tab open while connected to the host.', 'Open OfflineMesh on a nearby Android phone and enable Bluetooth on both devices.')
  .replace('over Bluetooth and Wi-Fi.', 'over Bluetooth.')
  .replace('<script>', () => '<script>'+script.replace(/<\/script/gi,'<\\/script')+'</script>\n<script>');
fs.mkdirSync('apple/Generated',{recursive:true});
fs.writeFileSync('apple/Generated/mesh.html',html);
console.log('Apple client bytes', Buffer.byteLength(html));
