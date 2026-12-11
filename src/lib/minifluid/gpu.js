
export async function initGpu() {
    if (!navigator.gpu) {
        throw new Error('Browser does not support WebGPU.');
    }

    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
        throw new Error('Cannot acquire WebGPU adapter.')
    }

    const { vendor, architecture, description } = adapter.info;
    console.log('WebGPU Adapter Info:', {
        vendor,
        architecture,
        description,
    });

    const {
        maxStorageBufferBindingSize,
        maxStorageBufferPerShaderStage,
        maxComputeInvocationsPerWorkgroup,
        maxComputeWorkGroupsPerDimension,
    } = adapter.limits;

    console.log('WebGPU Adapter Limits:', {
        maxStorageBufferBindingSize,
        maxStorageBufferPerShaderStage,
        maxComputeInvocationsPerWorkgroup,
        maxComputeWorkGroupsPerDimension,
    });

    const device = await adapter.requestDevice();

    return { adapter, device };
}