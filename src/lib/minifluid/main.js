import { initGpu } from "./gpu";
export async function start() {
    const log = document.getElementById("log");
    try {
        const { adapter, device } = await initGpu();
    } catch (err) {
        console.error(err.message);
        if (log) log.textContent = `Error: ${err.message}`;
    }

    const canvas = document.getElementById("fluid");
    const context = canvas.getContext('webgpu');
    const format = navigator.gpu.getPreferredCanvasFormat(); // 'bgra8unorm'
    context.configure({
        device,
        format,
        alphaMode: 'opaque',
        usage: GPUTextureUsage.RENDER_ATTACHMENT, // can only be rendered
    });

    function frame(timeMs) {
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    const view = context.getCurrentTexture().createView();

    const encoder = createCommandEncoder();
    const pass = encoder.beginRenderPass({
        colorAttachments: [{
            view,
            clearValue: [r, g, b, 1],
            loadOp: 'clear',
            storeOp: 'store',
        }],
    });
}