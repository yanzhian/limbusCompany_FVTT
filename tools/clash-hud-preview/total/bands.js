function drawBands(frame, winner) {
  paintBands(g, w, h, time, frame, winner, plan.clashes[0] ?? Infinity, {
    angle: +by('angle').value,
    weight: +by('weight').value,
    size: +by('size').value,
  });
}
