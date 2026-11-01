import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Loader instances are runtime-owned, so asset textures never survive a disposed scene. */
export class ColorMapGLTFLoader extends GLTFLoader {}
