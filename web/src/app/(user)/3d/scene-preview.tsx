import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Part, Plan } from "./code-film";

function geometry(part: Part) {
    if (part.shape === "tube") {
        const path = new THREE.CurvePath<THREE.Vector3>();
        const points = part.points.map(point => new THREE.Vector3().fromArray(point));
        points.slice(1).forEach((point, index) => path.add(new THREE.LineCurve3(points[index], point)));
        return new THREE.TubeGeometry(path, Math.max(32, points.length * 3), part.radius, 10);
    }
    if (part.shape === "lathe") return new THREE.LatheGeometry(part.profile.map(point => new THREE.Vector2().fromArray(point)), 40).rotateX(Math.PI / 2);
    const [width, depth, height] = part.size;
    return part.shape === "sphere" ? new THREE.SphereGeometry(.5, 32, 24).scale(width, depth, height) : new THREE.BoxGeometry(width, depth, height);
}

function setup(canvas: HTMLCanvasElement, plan: Plan, select: (index: number | null) => void, move: (value: Plan["camera"]) => void) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, .5, 10000);
    camera.up.set(0, 0, 1);
    camera.position.fromArray(plan.camera.eye);
    const controls = new OrbitControls(camera, canvas);
    controls.target.fromArray(plan.camera.target);
    controls.minDistance = 1;
    controls.maxDistance = 1800;
    controls.update();
    const windowLight = new THREE.DirectionalLight(0xfff3e5, 2.1);
    windowLight.position.set(-2, -3, 4);
    const fill = new THREE.DirectionalLight(0xf3f8ff, 1.5);
    fill.position.set(2, 0, 1);
    const selection = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0xff9532));
    selection.visible = false;
    scene.add(windowLight, fill, new THREE.AmbientLight(0xffffff, 1.2), selection);
    const meshes = plan.objects.map(part => {
        const glass = part.material === "glass";
        const material = new THREE.MeshStandardMaterial({ color: part.color, metalness: ["metal","steel","brass"].includes(part.material) ? .38 : 0,
            roughness: .36, transparent: glass, opacity: glass ? .22 : 1, depthWrite: !glass, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geometry(part), material);
        mesh.position.fromArray(part.position);
        const [roll, pitch, yaw] = (part.rotation ?? [0,0,0]).map(THREE.MathUtils.degToRad);
        mesh.rotation.set(roll, pitch, yaw, "ZYX");
        scene.add(mesh);
        return mesh;
    });
    const draw = () => renderer.render(scene, camera);
    const observer = new ResizeObserver(() => {
        if (!canvas.clientHeight || !canvas.clientWidth) return;
        camera.aspect = canvas.clientWidth / canvas.clientHeight;
        camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(18 / plan.camera.lens / Math.max(1, camera.aspect)));
        camera.updateProjectionMatrix();
        renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
        draw();
    });
    observer.observe(canvas);
    controls.addEventListener("change", draw);
    controls.addEventListener("end", () => {
        if (camera.position.distanceTo(new THREE.Vector3().fromArray(plan.camera.eye)) > .001 || controls.target.distanceTo(new THREE.Vector3().fromArray(plan.camera.target)) > .001) {
            move({ lens: plan.camera.lens, eye: camera.position.toArray(), target: controls.target.toArray() });
        }
    });
    const start = new THREE.Vector2();
    canvas.onpointerdown = event => { start.set(event.clientX, event.clientY); };
    canvas.onpointerup = event => {
        if (event.button || start.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > 4) return;
        const rect = canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height), camera);
        const hit = ray.intersectObjects(meshes)[0];
        select(hit ? meshes.indexOf(hit.object as typeof meshes[number]) : null);
    };
    return {
        highlight(index: number | null) {
            selection.visible = index !== null;
            if (index !== null) selection.box.setFromObject(meshes[index]);
            draw();
        },
        dispose() {
            canvas.onpointerdown = canvas.onpointerup = null;
            observer.disconnect();
            controls.dispose();
            selection.dispose();
            meshes.forEach(mesh => { mesh.geometry.dispose(); mesh.material.dispose(); });
            renderer.dispose();
        },
    };
}

export default function ScenePreview({ plan, selected, select, move }: {
    plan: Plan; selected: number | null; select: (index: number | null) => void; move: (camera: Plan["camera"]) => void;
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const view = useRef<ReturnType<typeof setup> | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        try {
            view.current = setup(canvas.current!, plan, select, move);
            setFailed(false);
        } catch (error) {
            console.error(error);
            setFailed(true);
        }
        return () => { view.current?.dispose(); view.current = null; };
    }, [plan, select, move]);
    useEffect(() => view.current?.highlight(selected), [selected, plan, select, move]);
    return <>
        <canvas ref={canvas} aria-label="三维场景" className="absolute inset-0 size-full cursor-grab active:cursor-grabbing" />
        {failed && <p className="absolute inset-x-0 top-1/2 text-center text-sm" role="alert">WebGL 预览不可用，仍可渲染或导出工程</p>}
    </>;
}
