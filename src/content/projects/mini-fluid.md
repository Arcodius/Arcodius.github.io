---
title: "Mini Fluid"
summary: "An incompressible fluid solver built from scratch, from a 2D CPU prototype to a 3D CUDA implementation."
year: 2026
startDate: 2026-09-01
status: "in-progress"
tags: ["C++", "CUDA", "Fluid Simulation", "Numerical Methods"]
cover: "/images/projects/mini-fluid/first.png"
coverAlt: "A fluid jet in the 2D simulation"
featured: true
links: []
---

## Project Goal

I built this project to understand fluid simulation by implementing advection, boundary conditions, and pressure projection, then extending the solver from 2D to 3D on the GPU. The goal has since grown: MiniFluid is now an interactive smoke simulator with a lit volume renderer, a profiler, and solid obstacles that the smoke flows around.

## Where It Started

The first version was a 2D solver on a staggered MAC grid. Velocity and dye were advected with a semi-Lagrangian method. A pressure Poisson equation, solved with Jacobi iterations, removed the divergence from the velocity field.

<video autoplay muted loop playsinline preload="metadata">
  <source src="/videos/mini-fluid/first.mp4" type="video/mp4" />
  Your browser does not support HTML video.
</video>

![Divergence visualization](/images/projects/mini-fluid/divergence.png)

The 3D CUDA port came next, first visualized as density slices.

![Slices of 3D fluid density](/images/blogs/fluid_slices.png)

On a 64 × 64 × 32 grid, the CUDA simulation step took 2.84 ms versus 126.15 ms for the CPU version, about **44× faster**. After that I wrote a camera and a CUDA ray-marching kernel to render the density as smoke.

![First Volumetric Rendering](/images/projects/mini-fluid/fluid-3d.png)

That was a working 3D solver, but the smoke still looked flat and the grid was small. The rest of this post covers what I changed since.

## Making the Smoke Look Like Smoke

### A better simulation

A plain semi-Lagrangian solver with a density source gives a blob that diffuses away. Several changes made it behave more like real smoke:

- **Temperature and buoyancy.** I added a temperature field. Hot smoke rises through a Boussinesq buoyancy force, `f_y = beta * T - alpha * s`, and the temperature cools over time.
- **Vorticity confinement.** Numerical dissipation damps small swirls. Vorticity confinement computes the curl of the velocity and pushes it back in as a force. Most of the small-scale detail comes from this.
- **Better advection.** Backtracing now uses a second-order midpoint (RK2) step. Density and temperature use MacCormack advection, which is sharper, with a clamp to avoid overshoot.
- **Animated emitters.** Sources can be spheres or thin disks, modulated by animated noise, and they can orbit or pulse. Together with the other changes this gives four scenes: a buoyant plume, colliding jets, smoke rings, and a wandering source.
- **Open boundaries.** The top and sides are now open, so smoke leaves the domain instead of piling up against the walls and showing the shape of the box. Only the floor is solid.

![The four built-in scenes](/images/projects/mini-fluid/smoke-scenes.png)

Two things I got wrong along the way:

- I first enabled MacCormack for velocity as well. Combined with vorticity confinement it amplified grid-scale noise, and the render looked grainy. It is now off for velocity.
- One octave of the emitter noise had a frequency close to the grid resolution, which produced the same graininess. I cut the noise to two octaves.

### A multigrid pressure solver

The pressure solve was the most expensive part of each step. The original 100 Jacobi iterations were also not very accurate on a large grid, because Jacobi removes high-frequency error quickly but long-wavelength error very slowly.

I replaced them with a **geometric multigrid V-cycle**: a few red-black Gauss-Seidel smoothing sweeps on the fine grid, then the residual is restricted to a coarser grid, solved there, and the correction is interpolated back. The previous step's pressure is the initial guess. Two V-cycles per step now do better than 100 Jacobi iterations did. On the plume scene, the maximum divergence after projection is about 0.06, against about 26 before it.

The open boundaries caused a problem here. Each level put its zero-pressure ghost cell one cell outside the domain. On a coarse level one cell is much larger, so the boundary landed in the wrong physical place, and the solver diverged within a few steps. The fix was to weight the boundary term on each level so the boundary stays at the same physical position.

### Lighting the volume

The renderer used to accumulate opacity of a fixed smoke color. Now it is lit:

1. **Light volume.** Each frame I compute, for every cell, the optical depth toward the sun (for self-shadowing) and straight up toward the sky (for ambient occlusion).
2. **Scattering.** At each ray-march sample, sun light goes through a Henyey-Greenstein phase function. A three-octave sum approximates multiple scattering: each octave is dimmer, penetrates further, and is less anisotropic. Sky ambient light is added, and in-scattering is integrated analytically over each step.
3. **Scene.** The floor receives shadows from the smoke, the background is a sky gradient with a sun halo, and the output is ACES tone mapped. Hot smoke can optionally glow orange.
4. **Speed.** Density now lives in a 3D CUDA texture, so the hardware does the trilinear filtering. The render resolution went from 128² to 768².

![Unlit, lit, and lit with emission renderings of the same frame](/images/projects/mini-fluid/smoke-lighting.png)

## Measuring It

Once the project had many moving parts, I needed numbers. I added a runtime profiler, opened with `F1`, built with ImGui. It has:

- GPU stage timings using CUDA events. They are read after the render readback has already waited for the GPU, so the profiler adds no extra synchronization.
- CPU stage timings, a rolling frame-rate graph, and statistics such as average FPS and 1% low.
- Solver diagnostics from GPU reductions: divergence before and after projection, the pressure residual, the CFL number, kinetic energy, and smoke mass. A NaN in a field shows up in its maximum, so numerical blow-ups are easy to find.
- CSV export, and a small Python script that turns a recording into charts.

![Per-stage breakdown of a simulation step](/images/projects/mini-fluid/sub_pie.png)

On an RTX 3070 with a 128 × 192 × 128 grid, a simulation step takes about **6.3 ms**. Before the multigrid change, a 128³ grid took about 23 ms. The pressure solve is about 2.3 ms of that, advection about 2.2 ms, and the forces about 1.2 ms. Light volume generation is about 1.4 ms and ray marching about 0.8 ms. The application runs at roughly 150 FPS while the simulation stays real time.

## Latest: Solid Obstacles

The newest feature is a solid object inside the domain. The first test is a sphere, and I plan to add more shapes. It needed work in both the simulation and the renderer.

### Describing the solid: signed distance fields

A solid is described by a **signed distance field (SDF)**: `phi(p)` is the distance from point `p` to the surface, negative inside and positive outside. For a sphere that is just `length(p - center) - radius`. An SDF is convenient for two reasons:

- The solver only needs a binary mask. A cell is solid when `phi < 0` at its center. I bake the SDF into a mask on the CPU and upload it.
- The renderer can use the same field directly. Its gradient gives the surface normal, and it allows sphere tracing (below).

### Making the fluid respect the solid

Four things in the solver had to change:

1. **Velocity.** Any face that touches a solid cell gets zero velocity. The same rule is applied inside the pressure-gradient step, so the projection does not write velocity into the solid.
2. **Pressure Poisson equation.** A solid neighbor acts as a Neumann wall: it contributes nothing to the neighbor sum or the neighbor count. Solid cells themselves are pinned to zero pressure, and a fluid cell with no fluid neighbors is skipped.
3. **Multigrid hierarchy.** Each coarse level needs its own solid mask. A coarse cell is solid only if **all eight** of its fine children are solid. Partly solid cells stay fluid, so a coarse level can never close a gap that the fine level still has open. Closing a gap would make the coarse correction wrong.
4. **Smoke.** Density and temperature are cleared inside solid cells after advection, so smoke cannot leak into the sphere.

One detail: `cudaMalloc` does not zero memory. I clear the solid masks once, and the fluid reset leaves them alone, so resetting a scene does not remove the obstacle.

### Rendering the solid

The renderer reads the SDF through a 3D texture and uses it in four ways:

- **Sphere tracing.** To find the surface along a ray, I step by the distance the SDF reports. Nothing is closer than `phi`, so such a step cannot jump over the surface. I use 0.9 of the distance for a safety margin against texture interpolation error.
- **Shading.** The surface normal is the normalized gradient of the SDF, from central differences. Shading is Lambert sun light, dimmed by smoke between the surface and the sun, plus a hemispherical sky term and the same distance haze as the floor.
- **Occlusion.** Smoke is integrated only up to the nearest opaque surface, either the solid or the floor, so smoke behind the sphere is hidden.
- **Shadows.** For the light volume, each cell traces toward the sun, and a cell in the sphere's shadow gets a very large optical depth. The sphere also casts a shadow on the floor. In the sky-occlusion column pass, entering the solid blocks the sky for everything below it. The "blocked" depth is a large finite number (30) and not infinity, because the light volume is linearly filtered, and `inf * 0` gives NaN.

![Smoke flowing around a solid sphere](/images/projects/mini-fluid/solid-sphere.png)

## Troubleshooting

Current simulation has some artifacts on shadow edges:

![Shadow artifacts](/images/projects/mini-fluid/artifact.png)

The jagged edge stays fixed in world space as the camera moves, so the problem is in the lighting data, not in screen-space sampling. Sun visibility for the smoke is precomputed into a light volume with one texel per simulation cell. Each texel traced a single ray from its cell center toward the sun. If the ray hit the sphere, the texel stored a large "opaque" optical depth (τ = 30); otherwise it stored the smoke's optical depth. Two things combine to cause the staircase. 

- First, a yes/no test at cell centers turns the smooth cylinder of shadow behind the sphere into a set of voxels. 
- Second, the ray marcher filters that optical depth trilinearly and then computes exp(-τ). Blending 30 with a value near zero gives a curve that falls off a cliff: a shadowed neighbor needs only about 2% of the interpolation weight to push transmittance below 0.5. So the filtered edge doesn't blur the voxel staircase; it puts it on display. The floor shadow didn't have this problem, because it traces the sphere per pixel.

The fix keeps the solid out of the optical depth and stores it as its own visibility in [0, 1]. The light volume became a float4 holding smoke depth toward the sun and the sky, plus solid visibility toward the sun and the sky. The visibility is also made continuous. The shadow ray doesn't stop when it reaches the surface: it keeps sphere-tracing through the solid and records the minimum signed distance along the way. A ramp one cell wide then maps that distance to visibility:

```cpp
visibility = saturate(0.5f + minSignedDistance / cellSize);
```

A texel now encodes where the silhouette falls inside its cell, not just whether its center is shadowed. Linear filtering of a value in [0, 1] then reconstructs a smooth edge that sits between voxel centers. The renderer multiplies the smoke transmittance by this visibility. The floor uses the same function per pixel, so both shadows have the same softness. The cost is two extra short SDF traces per voxel per frame, and twice the memory for the light volume. Now we can render smooth shadows on the smoke.

![Fixed version](/images/projects/mini-fluid/artifact-fixed.png)

## Current Limitations

- The solid is **static**, and only a sphere is supported so far.
- Solid cells are binary, so the surface is voxelized. The fluid sees a staircase boundary even though the render uses the smooth SDF.
- The pressure solve runs a fixed number of V-cycles with no convergence test, so a small residual divergence remains.
- Velocity advection is still first-order, so small eddies are partly smoothed away.
- Multiple scattering is an approximation, and sky occlusion looks only straight up.

## What's Next

- More shapes and combinations of SDFs, such as boxes and unions.
- Better boundary conditions at the solid surface, using the SDF to compute fractional cell coverage instead of a binary mask.
- Moving solids that push the smoke.

The code is on GitHub: [Arcodius/MiniFluid](https://github.com/Arcodius/MiniFluid).
