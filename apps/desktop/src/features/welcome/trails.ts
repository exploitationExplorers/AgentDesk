import * as THREE from "three";

// Sample by travelled distance so the ribbons retain their shape across refresh rates.
export function flightTrail(color: number) {
  const count = 32;
  const positions = new THREE.BufferAttribute(new Float32Array(count * 6), 3);
  const geometry = new THREE.BufferGeometry();
  const indices: number[] = [];
  const colors: number[] = [];
  const tint = new THREE.Color(color);
  const history = Array.from({ length: count }, () => new THREE.Vector2());
  for (let i = 0; i < count; i++) {
    const vertex = i * 2;
    if (i) indices.push(vertex - 2, vertex - 1, vertex, vertex - 1, vertex + 1, vertex);
    for (let side = 0; side < 2; side++)
      colors.push(tint.r, tint.g, tint.b, (1 - i / count) ** 1.3);
  }
  geometry.setAttribute("position", positions);
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  const material = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide,
    vertexColors: true,
    depthWrite: false,
    transparent: true,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  const normal = new THREE.Vector2();
  const point = new THREE.Vector2();
  function follow(center: THREE.Vector3, strength: number, size: number) {
    if (strength < 0.03) {
      mesh.visible = false;
      return;
    }
    point.set(center.x, center.y);
    if (!mesh.visible || history[0]!.distanceTo(point) > size * 1.7)
      history.forEach((previous) => previous.copy(point));
    mesh.visible = true;
    material.opacity = strength * 0.82;
    const steps = Math.min(count, Math.ceil(history[0]!.distanceTo(point) / 7));
    for (let i = count - 1; i >= steps; i--) history[i]!.copy(history[i - steps]!);
    for (let i = steps - 1; i >= 0; i--)
      history[i]!.lerpVectors(point, history[Math.min(steps, count - 1)]!, i / steps);
    for (let i = 0; i < count; i++) {
      const { x, y } = history[i]!;
      normal
        .subVectors(history[Math.max(0, i - 1)]!, history[Math.min(count - 1, i + 1)]!)
        .normalize()
        .multiplyScalar(size * 0.064 * (1 - i / count));
      positions.setXYZ(i * 2, x - normal.y, y + normal.x, -450);
      positions.setXYZ(i * 2 + 1, x + normal.y, y - normal.x, -450);
    }
    positions.needsUpdate = true;
  }
  return { mesh, follow };
}
