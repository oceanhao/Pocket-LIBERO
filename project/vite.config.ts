import {defineConfig,type Plugin} from 'vite'

// Emscripten receives the bundled compressed WASM as bytes, including in the offline build.
const localPhysics=():Plugin=>({
  name:'pocket-mujoco-wasm',
  enforce:'pre',
  transform(src,id){
    if(!id.endsWith('/src/runtime/mujoco.mjs'))return
    return src.replace('new URL("mujoco.wasm",import.meta.url).href','"mujoco.wasm"')
              .replace('await import("module")','{}')
              .replaceAll('import.meta.url','self.location.href')
  }
})
export default defineConfig({
  base:'./',
  plugins:[localPhysics()],
  optimizeDeps:{include:['three','three/addons/controls/OrbitControls.js','three/addons/geometries/RoundedBoxGeometry.js','three/addons/environments/RoomEnvironment.js','@noble/hashes/sha2.js','meshoptimizer/meshopt_decoder.module.js','@noble/hashes/utils.js','fflate','lucide','@tensorflow/tfjs-core','@tensorflow/tfjs-backend-wasm']},
  // Classic blob workers can also run when the HTML is opened from file://.
  worker:{format:'iife',plugins:()=>[localPhysics()]},
  build:{target:'es2022',assetsInlineLimit:0,chunkSizeWarningLimit:1400}
})
