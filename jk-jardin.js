// The public restaurant stones have distinctive mineral bands. Compare their
// internal texture locally. Never use this result to grant an activation.
(() => {
'use strict';
const SIZE = 112, R = 13;
const points = [];
for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++)
  if (x*x + y*y <= R*R) points.push([x/R, y/R]);

function readFace(cv, amber) {
  const small = document.createElement('canvas');
  small.width = small.height = SIZE;
  const ctx = small.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  // In low light the regular colour detector may crop a single bright
  // stripe. In that case check the central square of the camera as well.
  const w = cv.videoWidth || cv.width, h = cv.videoHeight || cv.height;
  const edge = Math.min(w, h);
  if (!edge) return;
  ctx.drawImage(cv, (w-edge)/2, (h-edge)/2, edge, edge, 0, 0, SIZE, SIZE);
  const rgb = ctx.getImageData(0, 0, SIZE, SIZE).data, mask = [], field = new Float32Array(SIZE*SIZE);
  let cx = 0, cy = 0;
  for (let i = 0; i < field.length; i++) {
    const r = rgb[4*i], g = rgb[4*i+1], b = rgb[4*i+2];
    // Measure mineral bands in relative colour to limit sensitivity to exposure.
    if (amber) {
      field[i] = Math.max(0, Math.min(1, (r-g)/(r+6)));
      if (r < 12 || field[i] < .14 || r <= b*1.36) continue;
    } else {
      field[i] = Math.max(0, Math.min(1, (b - (r+g)*.5) / (b+4)));
      if (b < 12 || field[i] < .13 || b <= g*1.055 || b <= r*1.055) continue;
    }
    mask.push(i); cx += i%SIZE; cy += Math.floor(i/SIZE);
  }
  const n = mask.length;
  if (n < SIZE*SIZE*(amber ? .028 : .036) || n > SIZE*SIZE*.73) return;
  cx /= n; cy /= n;
  let xx = 0, xy = 0, yy = 0;
  for (const i of mask) {
    const dx = i%SIZE-cx, dy = Math.floor(i/SIZE)-cy;
    xx += dx*dx; xy += dx*dy; yy += dy*dy;
  }
  const delta = Math.hypot(xx-yy, 2*xy);
  const long = Math.sqrt(2*(xx+yy+delta)/n), short = Math.sqrt(2*(xx+yy-delta)/n);
  if (short < long*.51 || short > long*.94 || n < Math.PI*long*short*.35) return;
  const angle = Math.atan2(2*xy, xx-yy)/2;
  return { field, cx, cy, long, short, angle };
}
function sample(face, angle, scale, ox, oy, out) {
  const {field, cx, cy, long, short} = face;
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let k = 0; k < points.length; k++) {
    const p = points[k], a = (p[0]*.83*scale+ox)*long, b = (p[1]*.83*scale+oy)*short;
    const x = cx+a*c-b*s, y = cy+a*s+b*c, i = Math.floor(x)+Math.floor(y)*SIZE;
    if (x < 0 || y < 0 || x >= SIZE-1 || y >= SIZE-1) return false;
    const u = x-Math.floor(x), v = y-Math.floor(y);
    out[k] = (1-v)*((1-u)*field[i]+u*field[i+1])+v*((1-u)*field[i+SIZE]+u*field[i+SIZE+1]);
  }
  return true;
}
function compare(a, b) {
  let x=0,y=0,xx=0,yy=0,xy=0;
  for(let i=0;i<a.length;i++) {
    x+=a[i];y+=b[i];xx+=a[i]*a[i];yy+=b[i]*b[i];xy+=a[i]*b[i];
  }
  const n = a.length, v = xx-x*x/n;
  return v < .002*n ? 0 : (xy-x*y/n)/Math.sqrt(v*(yy-y*y/n));
}
// 529 relative-colour samples per face, measured in the ellipse's own axes.
// The two rotations of the major axis resolve which end faces the camera.
// Low confidence falls through to the general scanner; never infer from hue alone.
const jardinIds = ['9hN46rNP7D1S7PjxuXDr', 'iJ44PUSQtAdz0unBEsq9'];
const jardinRefs = [
  'IH9IMWCQKoFiejciODwyHhg3R0M7czZ1dSUtKkk6OWhce3VugEV+iqGHLWZTVJJ1mKahXW+vZ5edkpiVfoGZmJdndkOHeZEodYoxipRUlocpPjqkeVGRZTpXfG42TzEfQno6ZjFOKH17GycwlI6giol7VSMWN2hXSIl8jothoqOzj8HEoK2Rlnt2PGJGa4FUhJxugXc9KbrW07jBz8W5f4p4eXZ+c3WAeohOf3ETACGd39bKnKtrcnVONzQcIyUfMUFWRUxOEwA8SX9ZTSEaFggKBgUDAwgNDBcAADdeEgIAGzEbDw0LAQAKBQUABAUGDwlMJyFPUkIdACgsRxYaDgEMBhMaCCVTMk9pWGdhclFaViYuL2YxTF9oQWBbcYBXiYlrfIRsMmlmY28nGxQkTGWPfmyJgoepjI+OYUdZbixSUTZUKjg1U1FCaVhkc21WYjgfHA8AGF5aZW46NCYLAghGMDRCPUs5O0xENUgZR1yZdjx+iGRZHwsQUYBgfpWKqMKxi0WIdIx9jW1YcG14OAQOUnaslriu1r+ux8CggWc2UCdEO3NbUlcpnIu8trSzvI6wn31ANQAHdE1fdmckgl6empa41UutkTwWAAAAZJ1EKFsIj4y0prG7gGAeAwAAABljcQALG0JuSVBxKzZBAAQEXS03OS0tIBE+PC5pRnABc2ZDXDgeZHZiShsAJRUAAA==',
  'OoNzcENIQVMzQF1hcmtibVRAeylJaGk/P8rTyLPIzm1yQx9EbjBPSIti09LZ4dzFxMuuqlthaXp4YkQsMtijn9/b1aK3msaiqpGOj5ylwms6Od6GoNWPtEiLYIk4nThaen6GqMl9kNfDk8XDx9m6s3tSN1lYZERhVFyFOIiUpODPwbvJ0djYs7YseHJnfIx3czUgHhMbMXLZzdKy0rXWyrCiebSyk5V3opN2PmMuLiJhgWSSj2+do4+aIFqyuMOwraekgZegslpeYJYBMl5hUzQyTRR0f1Z0eJqPrUWao6soSrjKXoBMYx41HhYARj4PX2qfYmhAZ3R4bmm1v52Gj8LIfUMtJUlVCR4JLWQ/P1lGNy4XVyyVfLuZnaicoWEOlp16jmxwUl9WORRZLQUkKFNnrpeYtINKEHZZWF6Nd2WGQzFVNUJaC4w8FmBLmJhjR2w7UII4XUpviT4/TCVGRwSXoZ6vuqFyqjlYThRdX0I1klALGAE0PC0Hbqux07ufwawQmq+HeDBkcIBWJzcDJEYFGq20x5mxfY8AcY6kkHyqYk52bWooP0wC28uesKVIAG1+vmhOal8YVk15ST9Kz8inS6k0EyhaSretlnUhGAFLHG5WpZGukjoIp4F7l45JAgAAADYIDlYlSCB7k4p/h25OFAAAUXo1FF+fk1V7XEFgYCkAXYGee4t1GgRHOjlIAA=='
].map(data => Float32Array.from(atob(data), c => c.charCodeAt(0)/255));
const fishIds = ['SKsx7WT8wfBnEO6C8mRU', 'SKsx7WT8wfBnEO6C8mRU_B'];
const fishRefs = [
  'KU9wc1kzKywtKB8dPKGwxLh+bEErLCwnJT4kYKu3sbbHvYNlOC0rLSoqTicfc7GzmZK5tqmUXz4xKy4vL5dJIB9ssre6sryqmohtQEZEMS8xL35PKBhVsL23oqyfkkJfQEpYWTgvLp6LUSUXbK6zvqmkmX5/VkVHWF5GOS8weJBzQh4UdLa1u7eji3RVaUtDUmRKQTg3L3l3bD4fE12ytri5upWJVGdGS1VnTT4+PTSHsq9pIBM3rKKVoKObopyFQD9TZE1DPzk4maSzhRwSJJmndSpepa2lez47T1xQRT49OXmjoqwsFRV7hYqDfKmcspc/OlRXRDk6R0NVL52dqVEYDUR7q7axs5+6lDs/WFU3LC4pRjx2oaSsahwTHWuSlqKxsrF9OEFaUDopLSw4V6WfpYwKGQBzg5ymqayYbDxBTUY1KisuLTSVpJqMIBMAXWmYrqa1jnQ0PUxGMicmKCY4YqKifSsMAgxniZ6lk4x3OENMQzAmJygpITKRjn82AQsALGOPmoR3gT48Rz4pISEnKDpIdXt1CgwAC017gn5ydTk3PDYnHiAiKFtpiy4GAQApX25sbWs0NDI2IB8kMicQRVYBBQAHQ19raXEzKTM5Ix0kJikCdg0CAQAuYHtUZSgjLDMtHDA4OjMABAAMP1lJRyobIjEwT1INAAAAHjlCQicSGlc+AgAABBw1LSkQAA==',
  'J5iQSCEyRjxMWTJFaWVhPissTTNDPEdLP1NNTE1WMC9RQDciKkBBX1FLQzY/SlVaKk1KUzwnKjk1ZlM5S0g8PD5FVlpPVklCRCEiMzBaUzJBT0Q/Q0NXg1FdUEU6JSEbJy5AWFRdT05KREhUq2lQZ1RBMx4aFyItOm5cYEpFXlBVS0iInVZpR05JJx0jHR4tN09WXENFRVVVVFVilEFkT1dCLBwgLBkdPEJAUD89O0ZSST5CVVNsQ0NFMRUVFykmQjxmTks1Oz9FRykgLThDZEE9Ox4NEQoNIj1JU2I4LDhASCAQKzxASUtDPSIJDAUHCxU0P1pPLiY0OT8cGh03QTU7Rz0zHw8GBgYLMzs2YUMoJzQzMTw1IyotMC81MC4OAgYKBxgxRkNjPiswMTElLh8hJy42MiETAhEKCwcrQjJKTjgtMz0tIB8hHykuIxgGCQEKFSAUMy4vZTQrKDU8JDIYIB4iFQMCBAMDBRAkHU1RU0McLDNBSkg0HyAeHwIABAMGAwANKTs/UmsjGDMsTERBKiAiCgIABAMLCQMGL0ZBTEEYEjU6Tzc4EwAJAwcJFQ8UHzBKYU8eEBczOzNFAAAJDAoTLDEwOkRjW0YXGyhAFCw9AAkWGCw/Rj9iX1B5JhcgOTIRHhckJzdBQ0dZYldoHyg7OB0NNjs8U1VPU3ByOEIlHVhQYF5PUVtHNCsXzQ=='
].map(data => Float32Array.from(atob(data), c => c.charCodeAt(0)/255));
function match(cv, amber) {
  const face = readFace(cv, amber);
  const refs = amber ? fishRefs : jardinRefs, ids = amber ? fishIds : jardinIds;
  if (!face) return null;
  const test = new Float32Array(points.length);
  let best = amber ? .76 : .64, faceId = null;
  for(const flip of [0,180]) for(let d=-15;d<=15;d+=3) {
    const theta = face.angle+(flip+d)*Math.PI/180;
    for (const scale of [.92,1,1.08]) for (const x of [-.07,0,.07]) for (const y of [-.07,0,.07]) {
      if (!sample(face,theta,scale,x,y,test)) continue;
      for (let k=0;k<refs.length;k++){
        const score=compare(test,refs[k]);
        if (score > best) { best = score; faceId = ids[k]; }
      }
    }
  }
  return faceId;
}
window.JardinStone = Object.freeze({ match: cv => match(cv, false) });
window.FishStone = Object.freeze({ match: cv => match(cv, true) });
})();
