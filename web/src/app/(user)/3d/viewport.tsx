import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { SceneObject } from "./scene";

function setup(canvas: HTMLCanvasElement, select: (id: string | null) => void) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.005, 3000);
    const controls = new OrbitControls(camera, canvas);
    controls.maxDistance = 1400;
    controls.minDistance = 0.025;
    const light = new THREE.DirectionalLight(0xfff4de, 2.2);
    light.position.set(4, 7, 3);
    const floor = new THREE.PlaneGeometry(100, 100, 100, 100).rotateX(-Math.PI / 2);
    floor.setIndex(null);
    const grid = new THREE.Points(floor, new THREE.PointsMaterial({
        size: 2, sizeAttenuation: false, transparent: true, opacity: 0.2,
    }));
    const shapes = {
        box: new THREE.BoxGeometry(),
        sphere: new THREE.SphereGeometry(0.5, 48, 32),
        cone: new THREE.ConeGeometry(0.5, 1, 48),
        cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 48),
    };
    const group = new THREE.Group();
    const selection = new THREE.Box3Helper(new THREE.Box3());
    selection.visible = false;
    scene.add(light, new THREE.HemisphereLight(0xeaf6ff, 0xd8e2dc, 1.85), grid, group, selection);

    let frame = 0;
    function render() {
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            renderer.render(scene, camera);
        });
    }
    function fit() {
        const bounds = new THREE.Box3().setFromObject(group);
        const radius = bounds.getSize(new THREE.Vector3()).length() / 2 || 2;
        bounds.getCenter(controls.target);
        const distance = radius * 4.2 / Math.min(1, camera.aspect);
        camera.position.set(4, 3, 6).setLength(Math.min(distance, controls.maxDistance)).add(controls.target);
        controls.update();
    }
    const size = new THREE.Vector2();
    function resize() {
        const { clientWidth, clientHeight } = canvas;
        if (!clientWidth || !clientHeight) return;
        if (size.x === clientWidth && size.y === clientHeight) return;
        size.set(clientWidth, clientHeight);
        renderer.setSize(clientWidth, clientHeight, false);
        const previousAspect = camera.aspect;
        camera.aspect = clientWidth / clientHeight;
        camera.updateProjectionMatrix();
        const scale = Math.min(1, previousAspect) / Math.min(1, camera.aspect);
        if (scale !== 1 && group.children.length) {
            camera.position.sub(controls.target).multiplyScalar(scale).add(controls.target);
            controls.update();
        }
        render();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    controls.addEventListener("change", render);

    let start: THREE.Vector2 | null = null;
    function down(event: PointerEvent) {
        start = event.isPrimary && event.button === 0 ? new THREE.Vector2(event.clientX, event.clientY) : null;
    }
    function up(event: PointerEvent) {
        if (!start || start.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > 4) return;
        const rect = canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2), camera);
        select(ray.intersectObjects(group.children)[0]?.object.name ?? null);
    }
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerup", up);

    const meshes = new Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>();
    let initialized = false;
    return {
        fit,
        setTheme(dark: boolean) {
            grid.material.color.setHex(dark ? 0xc8bddd : 0x64567c);
            if (selection.material instanceof THREE.LineBasicMaterial) selection.material.color.setHex(dark ? 0x6de4bb : 0x008468);
            render();
        },
        update(objects: SceneObject[], selectedId: string | null) {
            const added = objects.some((object) => !meshes.has(object.id));
            for (const [id, mesh] of meshes) {
                if (objects.some((object) => object.id === id)) continue;
                group.remove(mesh);
                mesh.material.dispose();
                meshes.delete(id);
            }
            selection.visible = false;
            for (const object of objects) {
                let mesh = meshes.get(object.id);
                if (!mesh) {
                    mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>(shapes[object.shape], new THREE.MeshStandardMaterial());
                    mesh.name = object.id;
                    group.add(mesh);
                    meshes.set(object.id, mesh);
                }
                mesh.geometry = shapes[object.shape];
                mesh.material.color.set(object.color);
                mesh.position.fromArray(object.position);
                mesh.scale.fromArray(object.size);
                if (object.id === selectedId) {
                    selection.box.setFromObject(mesh);
                    selection.visible = true;
                }
            }
            if (!initialized || added) fit();
            initialized = true;
            render();
        },
        dispose() {
            cancelAnimationFrame(frame);
            observer.disconnect();
            canvas.removeEventListener("pointerdown", down);
            canvas.removeEventListener("pointerup", up);
            controls.removeEventListener("change", render);
            controls.dispose();
            for (const mesh of meshes.values()) mesh.material.dispose();
            for (const geometry of Object.values(shapes)) geometry.dispose();
            selection.dispose();
            grid.geometry.dispose();
            grid.material.dispose();
            renderer.dispose();
        },
    };
}

export default function Viewport({ objects, selectedId, onSelect, dark, fitId }: {
    objects: SceneObject[];
    selectedId: string | null;
    onSelect: (id: string | null) => void;
    dark: boolean;
    fitId: number;
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const view = useRef<ReturnType<typeof setup> | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        try {
            view.current = setup(canvas.current!, onSelect);
            setFailed(false);
        } catch (error) {
            console.error("3D 视窗初始化失败", error);
            setFailed(true);
        }
        return () => {
            view.current?.dispose();
            view.current = null;
        };
    }, [onSelect]);
    useEffect(() => view.current?.setTheme(dark), [dark, onSelect]);
    useEffect(() => view.current?.update(objects, selectedId), [objects, selectedId, onSelect]);
    useEffect(() => { if (fitId) view.current?.fit(); }, [fitId]);
    return (
        <>
            <canvas ref={canvas} aria-label="3D 视窗" className="absolute inset-0 size-full cursor-grab active:cursor-grabbing" />
            {failed && <p role="alert" className="absolute inset-x-4 top-1/2 text-center text-sm">3D 预览不可用，请检查 WebGL。仍可通过对象列表编辑。</p>}
        </>
    );
}
