import { Mesh, Texture, type Object3D, type Material } from "three";

export function disposeScene(...roots: Object3D[]) {
  const materials = new Set<Material>();
  const maps = new Set<Texture>();
  for (const root of roots)
    root.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.geometry.dispose();
      for (const material of [node.material].flat()) materials.add(material);
    });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) maps.add(value);
    material.dispose();
  }
  for (const map of maps) {
    map.dispose();
    if (typeof ImageBitmap !== "undefined" && map.image instanceof ImageBitmap) map.image.close();
  }
}
