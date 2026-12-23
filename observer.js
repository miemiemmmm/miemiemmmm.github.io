/* Nearl marching observer: one unweighted particle count per grid point per frame.
   Coordinates, cutoff and the unit grid are in angstroms. */
(function () {
  'use strict';
  const root = document.getElementById('observer');
  const get = selector => root.querySelector(selector);
  const half = 8, side = half * 2 + 1, size = side ** 3;
  const index = (x, y, z) => ((z + half) * side + y + half) * side + x + half;
  const grid = Array.from({length: size}, (_, i) =>
    [i % side - half, Math.floor(i / side) % side - half, Math.floor(i / side ** 2) - half]);

  // Visit only the small bounding box of each atom's sphere. Integer sums make
  // both full-window statistics independent of the order of the stored frames.
  function calculate(frames, r) {
    const sum = new Uint32Array(size), sumSq = new Uint32Array(size);
    const low = a => Math.max(-half, Math.ceil(a - r));
    const high = a => Math.min(half, Math.floor(a + r));
    const instant = frames.map(frame => {
      const counts = new Uint8Array(size);
      for (let i = 0; i < frame.length; i += 3) {
        const a = frame[i], b = frame[i + 1], c = frame[i + 2];
        for (let z = low(c); z <= high(c); z++) {
          for (let y = low(b); y <= high(b); y++) {
            for (let x = low(a); x <= high(a); x++) {
              if ((x-a)**2 + (y-b)**2 + (z-c)**2 <= r*r) counts[index(x, y, z)]++;
            }
          }
        }
      }
      counts.forEach((v, k) => { sum[k] += v; sumSq[k] += v * v; });
      return counts;
    });
    const n = frames.length;
    const mean = Float64Array.from(sum, v => v / n);
    const std = Float64Array.from(sumSq, (v, k) => Math.sqrt(v*n - sum[k]**2) / n);
    return {instant, mean, std};
  }

  function camera(yaw, pitch) {
    const c = Math.cos(yaw), s = Math.sin(yaw), u = Math.cos(pitch), v = Math.sin(pitch);
    // Rows of the orthogonal world-to-screen transform. Positive depth faces the viewer.
    return [[c, 0, s], [-s*v, u, c*v], [-s*u, -v, c*u]];
  }
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const rotate = (view, p) => view.map(row => dot(row, p));
  function fit(canvas) {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  function context(canvas) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(canvas.width/canvas.clientWidth, 0, 0, canvas.height/canvas.clientHeight, 0, 0);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    return ctx;
  }
  function colour(hex) {
    return hex.slice(1).match(/../g).map(pair => parseInt(pair,16)/255);
  }

  // A single instanced draw for the nonzero voxels. Encode magnitude twice so
  // the weaker outer shell leaves the denser core visible through the gaps.
  function voxelRenderer(canvas) {
    const gl = canvas.getContext('webgl2', {alpha:true, antialias:true});
    if (!gl) return flatField(canvas);
    function shader(type, source) {
      const obj = gl.createShader(type);
      gl.shaderSource(obj, source);
      gl.compileShader(obj);
      if (!gl.getShaderParameter(obj, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(obj));
      return obj;
    }
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, `#version 300 es
      layout(location=0) in vec3 corner;
      layout(location=1) in vec4 voxel;
      uniform mat3 view;
      uniform vec2 scale;
      uniform vec3 lowTone, highTone;
      out vec3 tint;
      void main(){
        float t = voxel.w;
        vec3 p = (voxel.xyz + corner * (0.09 + 0.82 * t)) * view;
        gl_Position = vec4(p.xy * scale, -p.z/24., 1.);
        tint = mix(lowTone, highTone, pow(t, 1.15));
        vec3 normal = vec3(0.);
        normal[(gl_VertexID / 6) % 3] = 1.;
        float light = dot(normal * view, vec3(-0.4,0.68,0.6));
        tint *= 0.86 + 0.29 * (gl_VertexID < 18 ? light : -light);
      }`));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `#version 300 es
      precision mediump float;
      in vec3 tint;
      out vec4 pixel;
      void main(){ pixel=vec4(tint,1.); }`));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const loc = name => gl.getUniformLocation(program, name);
    const viewLoc = loc('view'), scaleLoc = loc('scale'), lowLoc = loc('lowTone'), highLoc = loc('highTone');
    const vertices = [];
    for (const sign of [1,-1]) {
      for (let axis = 0; axis < 3; axis++) {
        for (const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]]) {
          const xyz = [sign,a,b];
          for (let k=0; k<3; k++) vertices.push(xyz[(k+3-axis)%3]/2);
        }
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
    gl.enableVertexAttribArray(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.vertexAttribPointer(1,4,gl.FLOAT,false,0,0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribDivisor(1,1);
    gl.enable(gl.DEPTH_TEST);
    const data = new Float32Array(size * 4);
    let previous, count;
    return (values, max, view, scale, palette) => {
      if (previous !== values) {
        count = 0;
        values.forEach((value,i) => {
          if (!value) return;
          data.set(grid[i], count*4);
          data[count*4+3] = value/max;
          count++;
        });
        gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0,count*4), gl.DYNAMIC_DRAW);
        previous = values;
      }
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix3fv(viewLoc,false,view.flat());
      gl.uniform2f(scaleLoc, 2*scale/canvas.clientWidth, 2*scale/canvas.clientHeight);
      gl.uniform3fv(lowLoc, colour(palette.low));
      gl.uniform3fv(highLoc, colour(palette.high));
      gl.drawArraysInstanced(gl.TRIANGLES,0,36,count);
    };
  }

  // Same data and camera even when the browser has disabled WebGL.
  function flatField(canvas) {
    return (values,max,view,scale,palette) => {
      const ctx = context(canvas);
      ctx.translate(canvas.clientWidth/2, canvas.clientHeight/2);
      const points = [];
      values.forEach((v,i) => { if (v) points.push([...rotate(view, grid[i]),v/max]); });
      const lo = colour(palette.low), hi = colour(palette.high);
      points.sort((a,b) => a[2]-b[2]).forEach(([x,y,,t]) => {
        const d = scale*(.09+.82*t);
        ctx.fillStyle = 'rgb('+lo.map((a,i)=>Math.round(255*(a+(hi[i]-a)*t))).join(',')+')';
        ctx.fillRect(x*scale-d/2,-y*scale-d/2,d,d);
      });
    };
  }

  // The axis key uses the same camera as the atoms, including in the XY slice.
  function axesKey(canvas, view, palette) {
    const ctx = context(canvas);
    const length = canvas.clientWidth/2 - 12;
    ctx.translate(canvas.clientWidth/2, canvas.clientHeight/2);
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1.4;
    ['X','Y','Z'].forEach((label,i)=>{
      const x = view[0][i], y = -view[1][i];
      ctx.strokeStyle = ctx.fillStyle = i === 2 ? palette.probe : palette.ink;
      ctx.beginPath();
      ctx.moveTo(0,0);
      ctx.lineTo(x*length,y*length);
      ctx.stroke();
      ctx.fillText(label,x*(length+7),y*(length+7));
    });
  }

  // Project the same 3D coordinates into both panes. Split bonds into short
  // depth-sorted segments to preserve occlusion as the user turns the molecule.
  function molecule(canvas, frame, elements, bonds, probe, radius, view, scale, palette) {
    const ctx = context(canvas);
    ctx.translate(canvas.clientWidth/2, canvas.clientHeight/2);
    ctx.scale(scale,-scale);
    const [px,py] = rotate(view,probe);
    // Keep the 3D distance test separate from the projected disk hit test.
    const overlaps = (x,y) => (x-px)**2 + (y-py)**2 <= radius*radius;
    const points = [], objects = [];
    const atoms = {C:palette.carbon, O:'#c7573f', N:'#477ea2'};
    elements.forEach((element,i) => {
      const coord = frame.slice(i*3,i*3+3);
      const [x,y,z] = rotate(view,coord);
      const active = coord.reduce((sum,v,j)=>sum+(v-probe[j])**2,0) <= radius*radius;
      const r = active ? .40 : .325;
      points.push([x,y,z]);
      objects.push({z:z+r*.65, active, draw() {
        ctx.globalAlpha = !active && overlaps(x,y) ? .18 : 1;
        const base = active ? '#e79b31' : atoms[element];
        const shade = ctx.createRadialGradient(x-.13,y+.14,.01,x,y,r);
        shade.addColorStop(0,'#fff6de');
        shade.addColorStop(.38,base);
        shade.addColorStop(1,active?'#904907':'#242629');
        ctx.fillStyle = shade;
        ctx.beginPath();
        ctx.arc(x,y,r,0,Math.PI*2);
        ctx.fill();
      }});
    });
    ctx.lineCap = 'round';
    bonds.forEach(([a,b]) => {
      const start = points[a], delta = points[b].map((x,i)=>(x-start[i])/6);
      for (let k=0;k<6;k++) {
        const [x,y,z] = start.map((v,i)=>v+k*delta[i]);
        objects.push({z:z+delta[2]/2, draw(){
          ctx.globalAlpha = overlaps(x,y) ? .28 : 1;
          ctx.lineWidth = .16;
          ctx.strokeStyle = palette.bond;
          ctx.beginPath();
          ctx.moveTo(x,y);
          ctx.lineTo(x+delta[0],y+delta[1]);
          ctx.stroke();
        }});
      }
    });
    ctx.translate(px,py);
    ctx.beginPath();
    ctx.arc(0,0,radius,0,2*Math.PI);
    ctx.fillStyle = '#dc941e20';
    ctx.fill();
    ctx.translate(-px,-py);
    // Draw counted atoms last so projected neighbours cannot hide them.
    objects.sort((a,b)=>Number(!!a.active)-Number(!!b.active) || a.z-b.z).forEach(item=>item.draw());
    ctx.globalAlpha = 1;
    ctx.translate(px,py);
    ctx.lineWidth = 1.4/scale;
    ctx.strokeStyle = palette.probe;
    ctx.beginPath();
    ctx.arc(0,0,radius,0,2*Math.PI);
    ctx.stroke();
    ctx.globalAlpha = .65;
    ctx.setLineDash([3/scale,3/scale]);
    for (const axis of [0,1,2]) {
      ctx.beginPath();
      ctx.ellipse(0,0,radius,radius*Math.abs(view[2][axis]),
        Math.atan2(view[1][axis],view[0][axis])+Math.PI/2,0,2*Math.PI);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  function plot(canvas, series, position, palette) {
    const ctx = context(canvas);
    const w=canvas.clientWidth, h=canvas.clientHeight;
    const dx = (w-22)/(series.length-1);
    ctx.translate(17,0);
    const max = Math.max(2,...series);
    const y = n => h-5-n/max*(h-12);
    ctx.font = '10px monospace';
    ctx.fillStyle = palette.bond;
    ctx.strokeStyle = palette.rule;
    for (const n of [0,max]) {
      ctx.fillRect(0,y(n),w-22,.5);
      ctx.fillText(n,-17,y(n)+3);
    }
    ctx.beginPath();
    series.forEach((n,i) => {
      if (i) ctx.lineTo(1+dx*i,y(series[i-1]));
      ctx.lineTo(1+dx*i,y(n));
    });
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = palette.ink;
    ctx.stroke();
    ctx.lineTo(w-22,y(0));
    ctx.lineTo(0,y(0));
    ctx.fillStyle = palette.probe+'24';
    ctx.fill();
    const x = 1+dx*position;
    ctx.fillStyle = palette.probe;
    ctx.fillRect(x-1,0,2,h);
    ctx.beginPath();
    ctx.arc(x,y(series[position]),4,0,2*Math.PI);
    ctx.fill();
  }

  function start({frames, elements, bonds}) {
    const left=get('#obs-molecule'), right=get('#obs-field'), trace=get('#obs-history');
    const play=get('#obs-play'), scrub=get('#obs-frame'), shuffle=get('#obs-shuffle');
    const key=get('#obs-axes');
    const axes=Array.from(root.querySelectorAll('.obs-position input'));
    const radiusInput=get('#obs-radius');
    const modes=root.querySelectorAll('[data-mode]');
    const chronological=frames.map((_,i)=>i);
    const scopes=root.querySelectorAll('[data-scope]'), handle=get('.obs-handle');
    let renderField=voxelRenderer(right);
    let slicing=false, single=false;
    let radius, probe, view, fields, mode, order, position, palette, yaw, pitch;
    let visible=false, playing=!matchMedia('(prefers-reduced-motion: reduce)').matches;
    let timer, pending, lastField, lastCamera, lastPalette, lastScale, lastLayer;

    function colours() {
      const style=getComputedStyle(root);
      const css=name=>style.getPropertyValue('--'+name).trim();
      const dark=style.colorScheme==='dark';
      root.style.setProperty('--probe',dark?'#ffc36a':'#ae5d08');
      root.style.setProperty('--field-low',dark?'#485859':'#bfb9ab');
      root.style.setProperty('--field-high',dark?'#ffc36a':'#ab5304');
      palette={low:css('field-low'),high:css('field-high'),probe:css('probe'),
        ink:css('text'),bond:css('muted'),carbon:dark?'#c2cac9':'#494c4a',rule:css('rule')};
    }
    function scale(canvas) {
      const width=canvas.clientWidth-20, height=canvas.clientHeight-20;
      if (canvas===right) {
        // Fit all grid centres independently of which observer is selected.
        const span=row=>2*half*row.reduce((sum,v)=>sum+Math.abs(v),0);
        return Math.min(width/span(view[0]),height/span(view[1]));
      }
      const [x,y]=rotate(view,probe);
      return Math.min(width/Math.max(2*Math.abs(x),14),height/Math.max(2*Math.abs(y),14));
    }
    const centre=canvas=>{
      const [x,y]=rotate(view,probe);
      return [canvas.clientWidth/2+x*scale(canvas),canvas.clientHeight/2-y*scale(canvas)];
    };
    function draw() {
      if (!left.clientWidth) return;
      const frame=order[position], point=index(...probe);
      const values=mode==='instant' ? fields.instant[frame] : fields[mode];
      const series=order.map(f=>fields.instant[f][point]);
      const count=series[position];
      if (lastCamera!==view || lastPalette!==palette) axesKey(key,view,palette);
      const [cx,cy]=centre(left);
      const diameter=Math.max(40,2*radius*scale(left));
      handle.style.left=cx+'px';
      handle.style.top=cy+'px';
      handle.style.width=handle.style.height=diameter+'px';
      molecule(left,frames[frame],elements,bonds,probe,radius,view,scale(left),palette);
      // Selecting a point only masks the display. Counts at every location
      // still use the same cutoff, frames and full-field colour scale.
      const layer=single ? 'point-'+point : slicing ? probe[2] : null;
      const zoom=scale(right);
      if (lastField!==values || lastCamera!==view || lastPalette!==palette || lastLayer!==layer || lastScale!==zoom) {
        const max=Math.max(...values);
        let displayed=values;
        if (single) {
          displayed=new Float64Array(size);
          displayed[point]=values[point];
        } else if (slicing) {
          displayed=values.map((v,i)=>grid[i][2]===layer?v:0);
        }
        renderField(displayed,max,view,zoom,palette);
        lastLayer=layer;
        lastScale=zoom;
        if (slicing) {
          right.parentElement.style.setProperty('--slice-grid',
            'radial-gradient(var(--muted) .7px, transparent 1px) center / '+zoom+'px '+zoom+'px');
        }
        get('#obs-max').textContent=max.toFixed(mode==='instant'?0:2);
        lastField=values;
        lastCamera=view;
        lastPalette=palette;
      }
      const [x,y]=centre(right);
      const target=get('.obs-target');
      target.style.left=x+'px';
      target.style.top=y+'px';
      target.classList.toggle('flip-x',x>right.clientWidth/2);
      target.classList.toggle('flip-y',y<40);
      plot(trace,series,position,palette);
      get('#obs-count').textContent=count+(count===1?' atom':' atoms');
      get('#obs-value').textContent=values[point].toFixed(mode==='instant'?0:2);
      get('#obs-stats').textContent='Mean '+fields.mean[point].toFixed(2)+' · SD '+fields.std[point].toFixed(2);
      get('#obs-time').textContent='Frame '+String(frame+1).padStart(3,'0')+' / '+frames.length;
      scrub.value=position+1;
      scrub.setAttribute('aria-valuetext','Frame '+(frame+1)+', count '+count);
    }
    function resize() {
      [left,right,trace,key].forEach(fit);
      lastField=lastCamera=null;
      draw();
    }
    function syncProbe() {
      explainShuffle();
      axes.forEach((input,i)=>{
        input.value=probe[i];
        input.nextElementSibling.textContent=probe[i];
      });
      draw();
    }
    function explainShuffle() {
      if (order===chronological) return;
      const point=index(...probe);
      const changes=sequence=>sequence.reduce((n,f,i)=>
        i && fields.instant[f][point]!==fields.instant[sequence[i-1]][point] ? n+1 : n, 0);
      get('#obs-note').textContent='Count changes between adjacent frames: '+
        changes(chronological)+' in order, '+changes(order)+' shuffled. '+
        'The full-window mean and standard deviation stay identical at every grid point.';
    }
    function updateMode(next) {
      mode=next;
      modes.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
      const shuffled=order!==chronological;
      shuffle.setAttribute('aria-pressed',String(shuffled));
      shuffle.textContent=shuffled?'Restore time':'Shuffle time';
      get('#obs-metric').textContent={instant:'Count',mean:'Mean',std:'Std. dev.'}[mode]+' · 0';
      const notes={
        instant:'Each observer counts atoms inside its own sphere. The crosshairs mark the same point in both views. Only amber atoms count at that point.',
        mean:'The field averages counts over all 100 frames. Larger cubes mark places where more atoms tend to gather.',
        std:'The field shows how much each count fluctuates across 100 frames. A constant count gives zero, even if different atoms trade places.'
      };
      if (shuffled) explainShuffle();
      else get('#obs-note').textContent=notes[mode];
      draw();
    }
    function updateRadius() {
      radius=Number(radiusInput.value);
      radiusInput.nextElementSibling.textContent=radius.toFixed(1)+' Å';
      fields=calculate(frames,radius);
      explainShuffle();
      draw();
    }
    function setScope(scope) {
      slicing=scope==='slice';
      single=scope==='one';
      view=slicing ? camera(0,0) : camera(yaw,pitch);
      scopes.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.scope===scope)));
      get('#obs-total').textContent=single?'1 point':slicing?'289 points':'4,913 points';
      right.parentElement.classList.toggle('sliced',slicing);
      get('.obs-views').classList.toggle('slicing',slicing);
    }
    scopes.forEach(b=>b.onclick=()=>{setScope(b.dataset.scope); draw();});
    function reset() {
      yaw=1.14; pitch=.34;
      setScope('all');
      order=chronological; position=0; mode='instant';
      probe=[1,0,3];
      radiusInput.value=2.5;
      updateRadius();
      syncProbe();
      updateMode(mode);
    }
    function playback() {
      clearInterval(timer);
      play.textContent=playing?'Pause':'Play';
      if (visible && playing && !document.hidden) {
        timer=setInterval(()=>{
          position=(position+1)%frames.length;
          draw();
        },125);
      }
    }
    play.onclick=()=>{ playing=!playing; playback(); };
    scrub.max=frames.length;
    scrub.oninput=()=>{
      playing=false;
      playback();
      position=Number(scrub.value)-1;
      draw();
    };
    shuffle.onclick=()=>{
      order=order===chronological?chronological.slice():chronological;
      if (order!==chronological) {
        for (let i=order.length-1;i>0;i--) {
          const j=Math.floor(Math.random()*(i+1));
          [order[i],order[j]]=[order[j],order[i]];
        }
      }
      updateMode(mode);
    };
    get('#obs-reset').onclick=reset;
    modes.forEach(b=>b.onclick=()=>updateMode(b.dataset.mode));
    radiusInput.oninput=()=>{
      cancelAnimationFrame(pending);
      pending=requestAnimationFrame(updateRadius);
    };
    axes.forEach((input,i)=>input.oninput=()=>{probe[i]=Number(input.value); syncProbe();});

    // Drag the observer in the camera plane, then snap back to the world grid.
    // The three sliders expose depth and provide a keyboard equivalent.
    // A click is cancelled by native scrolling, unlike pointerdown. Swiping
    // through a slice therefore never changes the selected point.
    right.onclick=e=>{
      if (!slicing) return;
      const snap=d=>Math.max(-half,Math.min(half,Math.round(d/scale(right))));
      probe=[snap(e.offsetX-right.clientWidth/2), snap(right.clientHeight/2-e.offsetY),probe[2]];
      syncProbe();
    };
    for (const surface of [left,right,handle]) {
      let drag;
      surface.onpointerdown=e=>{
        const moving=surface===handle;
        if (!e.isPrimary || e.button!==0 || (slicing && !moving)) return;
        surface.setPointerCapture(e.pointerId);
        drag={id:e.pointerId,x:e.clientX,y:e.clientY,moving,origin:probe.slice(),yaw,pitch,
          scale:scale(left),touch:e.pointerType==='touch'};
      };
      surface.onpointermove=e=>{
        if (!drag || drag.id!==e.pointerId) return;
        const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
        if (drag.moving) {
          probe=drag.origin.map((v,i)=>Math.min(half,Math.max(-half,
            Math.round(v+(dx*view[0][i]-dy*view[1][i])/drag.scale))));
          syncProbe();
        } else {
          // Wait for horizontal intent before rotating on touch screens.
          if (drag.touch && !drag.rotating && (Math.abs(dx)<6 || Math.abs(dy)>Math.abs(dx))) return;
          drag.rotating=true;
          yaw=drag.yaw+dx*.012;
          pitch=drag.pitch-dy*.012;
          view=camera(yaw,pitch);
          draw();
        }
      };
      surface.onlostpointercapture=()=>{drag=null;};
    }

    right.addEventListener('webglcontextlost',event=>event.preventDefault());
    right.addEventListener('webglcontextrestored',()=>{
      renderField=voxelRenderer(right);
      resize();
    });
    get('.obs-loading').remove();
    get('.experiment').hidden=false;
    colours();
    [left,right,trace,key].forEach(fit);
    reset();
    new ResizeObserver(resize).observe(root);
    document.addEventListener('themechange',()=>{colours();draw();});
    document.addEventListener('visibilitychange',playback);
    new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;playback();}).observe(root);
    playback();
  }

  const near=new IntersectionObserver(([entry])=>{
    if (!entry.isIntersecting) return;
    near.disconnect();
    fetch('data/villin.json').then(response=>{
      if (!response.ok) throw Error('Trajectory unavailable');
      return response.json();
    }).then(start).catch(error=>{
      console.error(error);
      get('.experiment').hidden=true;
      const warning=document.createElement('p');
      warning.className='obs-loading';
      warning.textContent='The demo could not start. Reload the page or see the Nearl paper below.';
      root.replaceChildren(warning);
    });
  },{rootMargin:'500px'});
  near.observe(root);
})();
