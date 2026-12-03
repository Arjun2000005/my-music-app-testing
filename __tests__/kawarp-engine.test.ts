import { afterEach, describe, expect, it, vi } from 'vitest';

import { KawarpEngine } from '../src/renderer/features/player/components/kawarp-engine';

function createMockWebGLContext() {
    const mockGl = {
        activeTexture: vi.fn(),
        ARRAY_BUFFER: 0x8892,
        attachShader: vi.fn(),
        bindAttribLocation: vi.fn(),
        bindBuffer: vi.fn(),
        bindFramebuffer: vi.fn(),
        bindTexture: vi.fn(),
        bufferData: vi.fn(),
        CLAMP_TO_EDGE: 0x812f,
        COLOR_ATTACHMENT0: 0x8ce0,
        COMPILE_STATUS: 0x8b81,
        compileShader: vi.fn(),
        createBuffer: vi.fn(() => ({})),
        createFramebuffer: vi.fn(() => ({})),
        createProgram: vi.fn(() => ({})),
        createShader: vi.fn(() => ({})),
        createTexture: vi.fn(() => ({})),
        deleteBuffer: vi.fn(),
        deleteFramebuffer: vi.fn(),
        deleteProgram: vi.fn(),
        deleteShader: vi.fn(),
        deleteTexture: vi.fn(),
        drawArrays: vi.fn(),
        enableVertexAttribArray: vi.fn(),
        FLOAT: 0x1406,
        FRAGMENT_SHADER: 0x8b30,
        FRAMEBUFFER: 0x8d40,
        framebufferTexture2D: vi.fn(),
        getProgramParameter: vi.fn(() => true),
        getShaderParameter: vi.fn(() => true),
        getUniformLocation: vi.fn(() => ({})),
        LINEAR: 0x2601,
        LINK_STATUS: 0x8b82,
        linkProgram: vi.fn(),
        pixelStorei: vi.fn(),
        RGBA: 0x1908,
        shaderSource: vi.fn(),
        STATIC_DRAW: 0x88e4,
        texImage2D: vi.fn(),
        texParameteri: vi.fn(),
        TEXTURE0: 0x84c0,
        TEXTURE1: 0x84c1,
        TEXTURE_2D: 0x0de1,
        TEXTURE_MAG_FILTER: 0x2800,
        TEXTURE_MIN_FILTER: 0x2801,
        TEXTURE_WRAP_S: 0x2802,
        TEXTURE_WRAP_T: 0x2803,
        TRIANGLES: 0x0004,
        uniform1f: vi.fn(),
        uniform1i: vi.fn(),
        uniform2f: vi.fn(),
        uniform3fv: vi.fn(),
        UNPACK_FLIP_Y_WEBGL: 0x9240,
        UNSIGNED_BYTE: 0x1401,
        useProgram: vi.fn(),
        VERTEX_SHADER: 0x8b31,
        vertexAttribPointer: vi.fn(),
        viewport: vi.fn(),
    };
    return mockGl;
}

describe('KawarpEngine', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('throws cleanly when WebGL is unavailable so fallback blurred cover remains visible', () => {
        const canvas = { getContext: vi.fn(() => null) } as unknown as HTMLCanvasElement;
        expect(() => new KawarpEngine(canvas)).toThrow(/WebGL not supported/);
    });

    it('initializes all 5 shader programs, renders single frame, and cleans up GL resources on dispose', () => {
        const gl = createMockWebGLContext();
        const canvas = {
            getContext: vi.fn(() => gl),
            height: 540,
            width: 960,
        } as unknown as HTMLCanvasElement;

        vi.stubGlobal(
            'requestAnimationFrame',
            vi.fn(() => 42),
        );
        vi.stubGlobal('cancelAnimationFrame', vi.fn());

        const engine = new KawarpEngine(canvas);
        expect(gl.createProgram).toHaveBeenCalledTimes(5);
        expect(gl.createFramebuffer).toHaveBeenCalledTimes(6);

        engine.start();
        expect(globalThis.requestAnimationFrame).toHaveBeenCalled();

        engine.dispose();
        expect(globalThis.cancelAnimationFrame).toHaveBeenCalledWith(42);
        expect(gl.deleteProgram).toHaveBeenCalledTimes(5);
        expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(6);
        expect(gl.deleteTexture).toHaveBeenCalledTimes(7);
        expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
    });

    it('enables premultiplied alpha WebGL context when bottomFade is true', () => {
        const gl = createMockWebGLContext();
        const getContext = vi.fn(() => gl);
        const canvas = {
            getContext,
            height: 600,
            width: 960,
        } as unknown as HTMLCanvasElement;

        const engine = new KawarpEngine(canvas, { bottomFade: true });
        expect(getContext).toHaveBeenCalledWith(
            'webgl',
            expect.objectContaining({
                alpha: true,
                premultipliedAlpha: true,
            }),
        );
        expect(gl.getUniformLocation).toHaveBeenCalledWith(expect.anything(), 'u_bottomFade');
        engine.dispose();
    });
});
