// 读取 WebM 视频轨的显示时间（毫秒）。BlockAdditional 里的透明通道不是额外帧。
// 只遍历需要的容器，不解码像素，也不根据时长猜帧率。
export function webmFrameTimes(buffer) {
  const data = new DataView(buffer);
  function uint(p, end) {
    if (end <= p || end - p > 8) throw Error("无效的 WebM 整数");
    let n = 0;
    while (p < end) n = n * 256 + data.getUint8(p++);
    return n;
  }
  function vint(p, id = false) {
    const first = data.getUint8(p);
    const length = Math.clz32(first) - 23;
    if (length > (id ? 4 : 8)) throw Error("无效的 WebM 元素");
    const flag = 128 >>> (length - 1);
    let value = id ? first : first - flag;
    let unknown = !id && value === flag - 1;
    for (let i = 1; i < length; i++) {
      const b = data.getUint8(p + i);
      value = value * 256 + b;
      unknown &&= b === 255;
    }
    return [unknown ? Infinity : value, p + length];
  }
  function* elements(p, end) {
    while (p < end) {
      const [id, sizeAt] = vint(p, true);
      const [size, start] = vint(sizeAt);
      p = size === Infinity ? end : start + size;
      if (start > end || p > end) throw Error("WebM 数据不完整");
      yield [id, start, p];
    }
  }
  let scale = 1000000, videoTrack;
  const clusters = [];
  for (const [tag, from, to] of elements(0, data.byteLength)) {
    if (tag !== 0x18538067) continue; // Segment
    for (const [id, start, end] of elements(from, to)) {
      if (id === 0x1549a966) {
        for (const [k, a, b] of elements(start, end)) if (k === 0x2ad7b1) scale = uint(a, b);
      } else if (id === 0x1654ae6b) {
        for (const [k, a, b] of elements(start, end)) {
          if (k !== 0xae) continue;
          let type, track;
          for (const [field, i, j] of elements(a, b)) {
            if (field === 0x83) type = uint(i, j);
            if (field === 0xd7) track = uint(i, j);
          }
          if (type === 1) videoTrack ??= track;
        }
      } else if (id === 0x1f43b675) clusters.push([start, end]);
    }
  }
  const times = [];
  for (const [start, end] of clusters) {
    let base = 0;
    function block(a, b) {
      const [track, at] = vint(a);
      if (track !== videoTrack || at + 3 > b) return;
      const flags = data.getUint8(at + 2);
      if (flags & 8) return; // invisible
      if (flags & 6) throw Error("暂不支持一块多帧的 WebM");
      times.push((base + data.getInt16(at)) * scale / 1000000);
    }
    for (const [id, a, b] of elements(start, end)) {
      if (id === 0xe7) base = uint(a, b);
      if (id === 0xa3) block(a, b);
      if (id === 0xa0) {
        for (const [k, i, j] of elements(a, b)) if (k === 0xa1) block(i, j);
      }
    }
  }
  if (!times.length || !scale) throw Error("没有读到 WebM 视频帧");
  return times.sort((a, b) => a - b);
}
