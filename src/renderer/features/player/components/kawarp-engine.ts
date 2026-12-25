const BLUR_SIZE = 128;
const WARP_SCALE = 0.18;
const MAX_FPS = 30;
const FRAME_MS = 1000 / MAX_FPS;
const FRAME_SLACK_MS = 2;

const VERTEX_SHADER = `
  attribute vec2 a_position;
  attribute vec2 a_texCoord;
  varying vec2 v_texCoord;
  void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
    v_texCoord = a_texCoord;
  }
`;

const KAWASE_BLUR_SHADER = `
  precision highp float;
  uniform sampler2D u_texture;
  uniform vec2 u_resolution;
  uniform float u_offset;
  varying vec2 v_texCoord;

  void main() {
    highp vec2 texelSize = 1.0 / u_resolution;
    highp vec4 color = vec4(0.0);

    color += texture2D(u_texture, v_texCoord + vec2(-u_offset, -u_offset) * texelSize);
    color += texture2D(u_texture, v_texCoord + vec2(u_offset, -u_offset) * texelSize);
    color += texture2D(u_texture, v_texCoord + vec2(-u_offset, u_offset) * texelSize);
    color += texture2D(u_texture, v_texCoord + vec2(u_offset, u_offset) * texelSize);

    gl_FragColor = color * 0.25;
  }
`;

const BLEND_SHADER = `
  precision highp float;
  uniform sampler2D u_texture1;
  uniform sampler2D u_texture2;
  uniform float u_blend;
  varying vec2 v_texCoord;

  void main() {
    vec4 color1 = texture2D(u_texture1, v_texCoord);
    vec4 color2 = texture2D(u_texture2, v_texCoord);
    gl_FragColor = mix(color1, color2, u_blend);
  }
`;

const TINT_SHADER = `
  precision highp float;
  uniform sampler2D u_texture;
  uniform vec3 u_tintColor;
  uniform float u_tintIntensity;
  varying vec2 v_texCoord;

  void main() {
    vec4 color = texture2D(u_texture, v_texCoord);
    float luma = dot(color.rgb, vec3(0.299, 0.587, 0.114));
    float darkMask = 1.0 - smoothstep(0.0, 0.5, luma);
    color.rgb = mix(color.rgb, u_tintColor, darkMask * u_tintIntensity);
    gl_FragColor = color;
  }
`;

const DOMAIN_WARP_SHADER = `
  precision highp float;
  uniform sampler2D u_texture;
  uniform float u_time;
  uniform float u_intensity;
  varying vec2 v_texCoord;

  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute(vec3 x) { return mod289(((x*34.0)+1.0)*x); }

  float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                        -0.577350269189626, 0.024390243902439);
    vec2 i  = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
    m = m*m; m = m*m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
    vec3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
  }

  void main() {
    vec2 uv = v_texCoord;
    float t = u_time * 0.08;

    vec2 q = vec2(
      snoise(uv * 0.5 + vec2(t * 0.6, t * 0.4)),
      snoise(uv * 0.5 + vec2(-t * 0.5, t * 0.7) + vec2(43.12, 17.89))
    );

    vec2 r = vec2(
      snoise(uv * 1.1 + q * 0.7 + vec2(t * 0.9, -t * 0.7)),
      snoise(uv * 1.1 + q * 0.7 + vec2(-t * 0.6, t * 1.0) + vec2(92.41, 61.27))
    );

    vec2 warp = (q * 0.6 + r * 0.4);
    vec2 warpedUV = uv + warp * (u_intensity * 0.28);
    warpedUV = clamp(warpedUV, 0.0, 1.0);

    gl_FragColor = texture2D(u_texture, warpedUV);
  }
`;

const OUTPUT_SHADER = `
  precision highp float;
  uniform sampler2D u_texture;
  uniform float u_saturation;
  uniform float u_dithering;
  uniform float u_time;
  uniform float u_scale;
  uniform float u_bottomFade;
  uniform vec2 u_resolution;
  varying vec2 v_texCoord;

  highp float hash(highp vec3 p) {
    p = fract(p * 0.1031);
    p += vec3(dot(p, p.zyx + 31.32));
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vec2 uv = (v_texCoord - 0.5) / u_scale + 0.5;
    uv = clamp(uv, 0.0, 1.0);

    vec4 color = texture2D(u_texture, uv);

    vec2 center = v_texCoord - 0.5;
    float vignette = 1.0 - dot(center, center) * 0.3;
    color.rgb *= vignette;

    float gray = dot(color.rgb, vec3(0.299, 0.587, 0.114));
    color.rgb = mix(vec3(gray), color.rgb, u_saturation);

    highp vec2 pixelPos = floor(v_texCoord * u_resolution);
    highp float n1 = hash(vec3(pixelPos, floor(u_time * 60.0)));
    highp float n2 = hash(vec3(pixelPos + vec2(37.0, 17.0), floor(u_time * 60.0)));
    highp float triDither = n1 + n2 - 1.0;

    if (u_bottomFade > 0.5) {
      float topPct = 1.0 - v_texCoord.y;
      float t = clamp((topPct - 0.14) / 0.82, 0.0, 1.0);
      float c = 0.5 + 0.5 * cos(3.14159265 * t);
      float fade = pow(c, 1.85);
      if (fade <= 0.001) {
        gl_FragColor = vec4(0.0);
      } else {
        // Integrate the darkening scrim in highp float before 8-bit quantization
        color.rgb *= 0.60;
        highp float outAlpha = clamp(fade + triDither * (1.25 / 255.0), 0.0, 1.0);
        highp vec3 premul = color.rgb * outAlpha + vec3(triDither * (0.9 / 255.0));
        gl_FragColor = vec4(clamp(premul, 0.0, outAlpha), outAlpha);
      }
    } else {
      color.rgb += (n1 - 0.5) * u_dithering;
      gl_FragColor = vec4(color.rgb, 1.0);
    }
  }
`;

export interface KawarpOptions {
    animationSpeed?: number;
    blurPasses?: number;
    bottomFade?: boolean;
    dithering?: number;
    maxFps?: number;
    saturation?: number;
    scale?: number;
    tintColor?: [number, number, number];
    tintIntensity?: number;
    transitionDuration?: number;
    warpIntensity?: number;
}

interface FboInfo {
    framebuffer: WebGLFramebuffer;
    height: number;
    texture: WebGLTexture;
    width: number;
}

export class KawarpEngine {
    private accumulatedTime = 0;
    private animationId: null | number = null;
    private animationSpeed = 1.0;

    private blendProgram: WebGLProgram;
    private blurFBO1: FboInfo;
    private blurFBO2: FboInfo;
    private blurPasses = 8;
    private blurProgram: WebGLProgram;
    private bottomFade = false;
    private readonly canvas: HTMLCanvasElement;

    private currentAlbumFBO: FboInfo;
    private disposed = false;
    private dithering = 0.008;
    private frameMs = FRAME_MS;
    private gl: WebGLRenderingContext;
    private hasImage = false;
    private isPlaying = false;
    private isTransitioning = false;
    private lastFrameTime = 0;
    private loadedSrc = '';
    private loadSequenceId = 0;
    private nextAlbumFBO: FboInfo;
    private outputProgram: WebGLProgram;
    private positionBuffer: WebGLBuffer;
    private saturation = 1.3;
    private scale = 1.18;
    private sourceTexture: WebGLTexture;
    private texCoordBuffer: WebGLBuffer;
    private tintColor: [number, number, number] = [0.157, 0.157, 0.235];
    private tintIntensity = 0.15;
    private tintProgram: WebGLProgram;
    private transitionDuration = 1000;
    private transitionFBO: FboInfo;
    private transitionStartTime = 0;
    private uniforms: {
        blend: Record<'blend' | 'texture1' | 'texture2', null | WebGLUniformLocation>;
        blur: Record<'offset' | 'resolution' | 'texture', null | WebGLUniformLocation>;
        output: Record<
            'bottomFade' | 'dithering' | 'resolution' | 'saturation' | 'scale' | 'texture' | 'time',
            null | WebGLUniformLocation
        >;
        tint: Record<'texture' | 'tintColor' | 'tintIntensity', null | WebGLUniformLocation>;
        warp: Record<'intensity' | 'texture' | 'time', null | WebGLUniformLocation>;
    };
    private warpFBO: FboInfo;
    private warpIntensity = 1.1;
    private warpProgram: WebGLProgram;

    constructor(canvas: HTMLCanvasElement, options: KawarpOptions = {}) {
        this.canvas = canvas;
        const alpha = Boolean(options.bottomFade);
        const gl = canvas.getContext('webgl', {
            alpha,
            antialias: false,
            depth: false,
            ...(alpha && { premultipliedAlpha: true }),
            preserveDrawingBuffer: false,
            stencil: false,
        });
        if (!gl) throw new Error('WebGL not supported');
        this.gl = gl;

        if (options.warpIntensity !== undefined) this.warpIntensity = options.warpIntensity;
        if (options.blurPasses !== undefined) this.blurPasses = options.blurPasses;
        if (options.bottomFade !== undefined) this.bottomFade = options.bottomFade;
        if (options.animationSpeed !== undefined) this.animationSpeed = options.animationSpeed;
        if (options.maxFps !== undefined && options.maxFps > 0) {
            this.frameMs = 1000 / options.maxFps;
        }
        if (options.transitionDuration !== undefined) {
            this.transitionDuration = options.transitionDuration;
        }
        if (options.saturation !== undefined) this.saturation = options.saturation;
        if (options.tintColor !== undefined) this.tintColor = options.tintColor;
        if (options.tintIntensity !== undefined) this.tintIntensity = options.tintIntensity;
        if (options.dithering !== undefined) this.dithering = options.dithering;
        if (options.scale !== undefined) this.scale = options.scale;

        this.blurProgram = this.createProgram(VERTEX_SHADER, KAWASE_BLUR_SHADER);
        this.blendProgram = this.createProgram(VERTEX_SHADER, BLEND_SHADER);
        this.tintProgram = this.createProgram(VERTEX_SHADER, TINT_SHADER);
        this.warpProgram = this.createProgram(VERTEX_SHADER, DOMAIN_WARP_SHADER);
        this.outputProgram = this.createProgram(VERTEX_SHADER, OUTPUT_SHADER);

        this.uniforms = {
            blend: {
                blend: gl.getUniformLocation(this.blendProgram, 'u_blend'),
                texture1: gl.getUniformLocation(this.blendProgram, 'u_texture1'),
                texture2: gl.getUniformLocation(this.blendProgram, 'u_texture2'),
            },
            blur: {
                offset: gl.getUniformLocation(this.blurProgram, 'u_offset'),
                resolution: gl.getUniformLocation(this.blurProgram, 'u_resolution'),
                texture: gl.getUniformLocation(this.blurProgram, 'u_texture'),
            },
            output: {
                bottomFade: gl.getUniformLocation(this.outputProgram, 'u_bottomFade'),
                dithering: gl.getUniformLocation(this.outputProgram, 'u_dithering'),
                resolution: gl.getUniformLocation(this.outputProgram, 'u_resolution'),
                saturation: gl.getUniformLocation(this.outputProgram, 'u_saturation'),
                scale: gl.getUniformLocation(this.outputProgram, 'u_scale'),
                texture: gl.getUniformLocation(this.outputProgram, 'u_texture'),
                time: gl.getUniformLocation(this.outputProgram, 'u_time'),
            },
            tint: {
                texture: gl.getUniformLocation(this.tintProgram, 'u_texture'),
                tintColor: gl.getUniformLocation(this.tintProgram, 'u_tintColor'),
                tintIntensity: gl.getUniformLocation(this.tintProgram, 'u_tintIntensity'),
            },
            warp: {
                intensity: gl.getUniformLocation(this.warpProgram, 'u_intensity'),
                texture: gl.getUniformLocation(this.warpProgram, 'u_texture'),
                time: gl.getUniformLocation(this.warpProgram, 'u_time'),
            },
        };

        this.positionBuffer = this.createBuffer(
            new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        );
        this.texCoordBuffer = this.createBuffer(
            new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
        );
        // Vertex attributes stay bound identically across all five fullscreen quad shader programs
        this.setupAttributes();

        this.sourceTexture = this.createTexture();
        this.blurFBO1 = this.createFramebuffer(BLUR_SIZE, BLUR_SIZE);
        this.blurFBO2 = this.createFramebuffer(BLUR_SIZE, BLUR_SIZE);
        this.currentAlbumFBO = this.createFramebuffer(BLUR_SIZE, BLUR_SIZE);
        this.nextAlbumFBO = this.createFramebuffer(BLUR_SIZE, BLUR_SIZE);
        this.transitionFBO = this.createFramebuffer(BLUR_SIZE, BLUR_SIZE);

        const [initW, initH] = this.warpSize();
        this.warpFBO = this.createFramebuffer(initW, initH);

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this.handleVisibilityChange);
        }
    }

    public dispose(): void {
        this.disposed = true;
        this.stop();
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this.handleVisibilityChange);
        }
        const gl = this.gl;
        gl.deleteProgram(this.blurProgram);
        gl.deleteProgram(this.blendProgram);
        gl.deleteProgram(this.tintProgram);
        gl.deleteProgram(this.warpProgram);
        gl.deleteProgram(this.outputProgram);
        gl.deleteBuffer(this.positionBuffer);
        gl.deleteBuffer(this.texCoordBuffer);
        gl.deleteTexture(this.sourceTexture);
        this.deleteFramebuffer(this.blurFBO1);
        this.deleteFramebuffer(this.blurFBO2);
        this.deleteFramebuffer(this.currentAlbumFBO);
        this.deleteFramebuffer(this.nextAlbumFBO);
        this.deleteFramebuffer(this.transitionFBO);
        this.deleteFramebuffer(this.warpFBO);
    }

    public hasImageFor(src?: null | string): boolean {
        return Boolean(
            src &&
            !this.disposed &&
            !this.gl.isContextLost() &&
            this.hasImage &&
            this.loadedSrc === src,
        );
    }

    public isContextLost(): boolean {
        return this.disposed || this.gl.isContextLost();
    }

    public async loadImage(src: string): Promise<void> {
        if (!src || this.disposed || this.gl.isContextLost()) return;
        if (this.hasImage && this.loadedSrc === src) {
            if (this.isPlaying && this.animationId === null) {
                this.lastFrameTime = performance.now();
                this.animationId = requestAnimationFrame(this.renderLoop);
            }
            return;
        }
        const loadId = ++this.loadSequenceId;

        const drawable = await fetchSquareSource(src, BLUR_SIZE);

        if (this.disposed || this.gl.isContextLost() || loadId !== this.loadSequenceId) {
            if (drawable instanceof ImageBitmap) drawable.close();
            return;
        }

        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawable);

        if (drawable instanceof ImageBitmap) drawable.close();

        this.loadedSrc = src;
        this.processNewImage();
        this.render(this.accumulatedTime, performance.now());
        if (this.isPlaying && this.animationId === null && !this.disposed) {
            this.lastFrameTime = performance.now();
            this.animationId = requestAnimationFrame(this.renderLoop);
        }
    }

    public renderSingleFrame(): void {
        if (!this.hasImage || this.disposed) return;
        this.render(this.accumulatedTime, performance.now());
    }

    public resize(): void {
        if (this.disposed) return;
        this.syncWarpFBO();
        if (this.hasImage) {
            this.render(this.accumulatedTime, performance.now());
        }
    }

    public start(skipInitialRender = false): void {
        if (this.isPlaying || this.disposed) return;
        this.isPlaying = true;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        const now = performance.now();
        if (this.hasImage && !skipInitialRender) {
            this.render(this.accumulatedTime, now);
        }
        this.lastFrameTime = now;
        this.animationId = requestAnimationFrame(this.renderLoop);
    }

    public stop(): void {
        this.isPlaying = false;
        if (this.animationId !== null) {
            cancelAnimationFrame(this.animationId);
            this.animationId = null;
        }
    }

    private blurSourceInto(targetFBO: FboInfo): void {
        const gl = this.gl;

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);

        gl.useProgram(this.tintProgram);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFBO1.framebuffer);
        gl.viewport(0, 0, BLUR_SIZE, BLUR_SIZE);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
        gl.uniform1i(this.uniforms.tint.texture, 0);
        gl.uniform3fv(this.uniforms.tint.tintColor, this.tintColor);
        gl.uniform1f(this.uniforms.tint.tintIntensity, this.tintIntensity);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        gl.useProgram(this.blurProgram);
        gl.uniform2f(this.uniforms.blur.resolution, BLUR_SIZE, BLUR_SIZE);
        gl.uniform1i(this.uniforms.blur.texture, 0);

        let readFBO = this.blurFBO1;
        let writeFBO = this.blurFBO2;

        for (let i = 0; i < this.blurPasses; i++) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, writeFBO.framebuffer);
            gl.viewport(0, 0, BLUR_SIZE, BLUR_SIZE);
            gl.bindTexture(gl.TEXTURE_2D, readFBO.texture);
            gl.uniform1f(this.uniforms.blur.offset, i + 0.5);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            const temp = readFBO;
            readFBO = writeFBO;
            writeFBO = temp;
        }

        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFBO.framebuffer);
        gl.viewport(0, 0, BLUR_SIZE, BLUR_SIZE);
        gl.bindTexture(gl.TEXTURE_2D, readFBO.texture);
        gl.uniform1f(this.uniforms.blur.offset, 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    private createBuffer(data: Float32Array): WebGLBuffer {
        const gl = this.gl;
        const buffer = gl.createBuffer();
        if (!buffer) throw new Error('Failed to create buffer');
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        return buffer;
    }

    private createFramebuffer(width: number, height: number): FboInfo {
        const gl = this.gl;
        const texture = this.createTexture();
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const framebuffer = gl.createFramebuffer();
        if (!framebuffer) throw new Error('Failed to create framebuffer');
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);

        return { framebuffer, height, texture, width };
    }

    private createProgram(vertexSource: string, fragmentSource: string): WebGLProgram {
        const gl = this.gl;
        const vs = this.createShader(gl.VERTEX_SHADER, vertexSource);
        const fs = this.createShader(gl.FRAGMENT_SHADER, fragmentSource);
        const program = gl.createProgram();
        if (!program) throw new Error('Failed to create program');
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.bindAttribLocation(program, 0, 'a_position');
        gl.bindAttribLocation(program, 1, 'a_texCoord');
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const error = gl.getProgramInfoLog(program);
            gl.deleteProgram(program);
            throw new Error(`Program link error: ${error}`);
        }
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return program;
    }

    private createShader(type: number, source: string): WebGLShader {
        const gl = this.gl;
        const shader = gl.createShader(type);
        if (!shader) throw new Error('Failed to create shader');
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const error = gl.getShaderInfoLog(shader);
            gl.deleteShader(shader);
            throw new Error(`Shader compile error: ${error}`);
        }
        return shader;
    }

    private createTexture(): WebGLTexture {
        const gl = this.gl;
        const texture = gl.createTexture();
        if (!texture) throw new Error('Failed to create texture');
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return texture;
    }

    private deleteFramebuffer(fbo: FboInfo): void {
        this.gl.deleteFramebuffer(fbo.framebuffer);
        this.gl.deleteTexture(fbo.texture);
    }

    private handleVisibilityChange = (): void => {
        if (typeof document === 'undefined' || document.visibilityState === 'hidden') return;
        if (!this.isPlaying || this.animationId !== null || this.disposed) return;
        this.lastFrameTime = performance.now();
        this.animationId = requestAnimationFrame(this.renderLoop);
    };

    private processNewImage(): void {
        if (!this.hasImage) {
            this.blurSourceInto(this.nextAlbumFBO);
            this.hasImage = true;
            this.isTransitioning = false;
            return;
        }

        const temp = this.currentAlbumFBO;
        this.currentAlbumFBO = this.nextAlbumFBO;
        this.nextAlbumFBO = temp;

        this.blurSourceInto(this.nextAlbumFBO);
        this.isTransitioning = true;
        this.transitionStartTime = performance.now();
    }

    private render(time: number, timestamp: number = performance.now()): void {
        if (!this.hasImage || this.disposed) return;

        const gl = this.gl;
        const width = Math.max(1, this.canvas.width);
        const height = Math.max(1, this.canvas.height);
        this.syncWarpFBO();

        let blendFactor = 1.0;
        if (this.isTransitioning) {
            const elapsed = timestamp - this.transitionStartTime;
            blendFactor = Math.min(1.0, elapsed / this.transitionDuration);
            if (blendFactor >= 1.0) {
                this.isTransitioning = false;
            }
        }

        let currentTexture: WebGLTexture;

        if (this.isTransitioning && blendFactor < 1.0) {
            gl.useProgram(this.blendProgram);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.transitionFBO.framebuffer);
            gl.viewport(0, 0, BLUR_SIZE, BLUR_SIZE);

            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, this.currentAlbumFBO.texture);
            gl.uniform1i(this.uniforms.blend.texture1, 0);

            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, this.nextAlbumFBO.texture);
            gl.uniform1i(this.uniforms.blend.texture2, 1);

            const easedBlend = 0.5 - 0.5 * Math.cos(blendFactor * Math.PI);
            gl.uniform1f(this.uniforms.blend.blend, easedBlend);
            gl.drawArrays(gl.TRIANGLES, 0, 6);

            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, null);

            currentTexture = this.transitionFBO.texture;
        } else {
            currentTexture = this.nextAlbumFBO.texture;
        }

        gl.useProgram(this.warpProgram);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.warpFBO.framebuffer);
        gl.viewport(0, 0, this.warpFBO.width, this.warpFBO.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, currentTexture);
        gl.uniform1i(this.uniforms.warp.texture, 0);
        gl.uniform1f(this.uniforms.warp.time, time);
        gl.uniform1f(this.uniforms.warp.intensity, this.warpIntensity);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        gl.useProgram(this.outputProgram);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.warpFBO.texture);
        gl.uniform1i(this.uniforms.output.texture, 0);
        gl.uniform1f(this.uniforms.output.saturation, this.saturation);
        gl.uniform1f(this.uniforms.output.dithering, this.dithering);
        gl.uniform1f(this.uniforms.output.time, time);
        gl.uniform1f(this.uniforms.output.scale, this.scale);
        gl.uniform1f(this.uniforms.output.bottomFade, this.bottomFade ? 1.0 : 0.0);
        gl.uniform2f(this.uniforms.output.resolution, width, height);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    private renderLoop = (timestamp: number): void => {
        if (!this.isPlaying || this.disposed) return;
        if (!this.hasImage) {
            this.animationId = null;
            return;
        }
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            this.animationId = null;
            return;
        }
        this.animationId = requestAnimationFrame(this.renderLoop);
        if (timestamp - this.lastFrameTime < this.frameMs - FRAME_SLACK_MS) return;
        const dt = Math.min(0.1, Math.max(0, (timestamp - this.lastFrameTime) / 1000));
        this.lastFrameTime = timestamp;
        this.accumulatedTime += dt * this.animationSpeed;
        this.render(this.accumulatedTime, timestamp);
    };

    private setupAttributes(): void {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.texCoordBuffer);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    }

    private syncWarpFBO(): void {
        const [width, height] = this.warpSize();
        if (this.warpFBO.width !== width || this.warpFBO.height !== height) {
            this.deleteFramebuffer(this.warpFBO);
            this.warpFBO = this.createFramebuffer(width, height);
        }
    }

    private warpSize(): [number, number] {
        return [
            Math.max(1, Math.round(this.canvas.width * WARP_SCALE)),
            Math.max(1, Math.round(this.canvas.height * WARP_SCALE)),
        ];
    }
}

const MAX_SQUARE_CACHE = 12;
const squareSourceCache = new Map<string, HTMLCanvasElement>();
const pendingSquareRequests = new Map<
    string,
    Promise<HTMLCanvasElement | HTMLImageElement | ImageBitmap>
>();

export async function fetchSquareSource(
    src: string,
    targetSize: number,
): Promise<HTMLCanvasElement | HTMLImageElement | ImageBitmap> {
    const cacheKey = `${src}|${targetSize}`;
    const cached = squareSourceCache.get(cacheKey);
    if (cached) {
        squareSourceCache.delete(cacheKey);
        squareSourceCache.set(cacheKey, cached);
        return cached;
    }

    const inFlight = pendingSquareRequests.get(cacheKey);
    if (inFlight) {
        return inFlight;
    }

    const request = (async (): Promise<HTMLCanvasElement | HTMLImageElement | ImageBitmap> => {
        const loadImg = (useCors: boolean): Promise<HTMLImageElement> =>
            new Promise((resolve, reject) => {
                const img = new Image();
                if (useCors) img.crossOrigin = 'anonymous';
                img.decoding = 'async';
                img.onload = () => resolve(img);
                img.onerror = () => reject(new Error(`Failed to load cover: ${src}`));
                img.src = src;
            });

        let source: HTMLImageElement | ImageBitmap | null = null;
        const isInlineUrl = src.startsWith('data:') || src.startsWith('blob:');
        if (isInlineUrl) {
            source = await loadImg(false);
        } else {
            try {
                let res = await fetch(src, { mode: 'cors' });
                if (!res.ok) {
                    res = await fetch(src, { cache: 'reload', mode: 'cors' });
                }
                if (res.ok) {
                    const blob = await res.blob();
                    source = await createImageBitmap(blob);
                }
            } catch {
                // Retry bypassing non-CORS disk cache entries left by regular <img> tags
                try {
                    const res = await fetch(src, { cache: 'reload', mode: 'cors' });
                    if (res.ok) {
                        const blob = await res.blob();
                        source = await createImageBitmap(blob);
                    }
                } catch {
                    // Fallback to CORS image element
                }
            }

            if (!source) {
                source = await loadImg(true);
            }
        }

        const w = source instanceof ImageBitmap ? source.width : source.naturalWidth;
        const h = source instanceof ImageBitmap ? source.height : source.naturalHeight;
        if (!w || !h) {
            if (source instanceof ImageBitmap) source.close();
            throw new Error(`Invalid cover dimensions: ${src}`);
        }

        // Center-crop and scale into a reusable targetSize x targetSize canvas for zero-latency revisits
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            const minDim = Math.min(w, h);
            const sx = (w - minDim) / 2;
            const sy = (h - minDim) / 2;
            ctx.drawImage(source, sx, sy, minDim, minDim, 0, 0, targetSize, targetSize);
            if (source instanceof ImageBitmap) source.close();
            if (squareSourceCache.size >= MAX_SQUARE_CACHE) {
                const oldestKey = squareSourceCache.keys().next().value;
                if (oldestKey !== undefined) {
                    squareSourceCache.delete(oldestKey);
                }
            }
            squareSourceCache.set(cacheKey, canvas);
            return canvas;
        }

        return source;
    })();

    pendingSquareRequests.set(cacheKey, request);
    try {
        return await request;
    } finally {
        pendingSquareRequests.delete(cacheKey);
    }
}

export function prefetchSquareSource(src?: null | string, targetSize = BLUR_SIZE): void {
    if (!src) return;
    void fetchSquareSource(src, targetSize).catch(() => {});
}
