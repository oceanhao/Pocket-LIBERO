// Inference-only NHWC GroupNorm (8 groups) for the TF.js WASM heap.
// No allocations, writable globals, stack storage or application-specific constants.
void group_norm(float* restrict x, const float* restrict weight, const float* restrict bias,
                const float* restrict residual, int image_pixels, int channels) {
  const int width = channels / 8;
  const int length = image_pixels * width;
  for (int image = 0; image < 2; image++) {
    for (int g = 0; g < channels; g += width) {
      double sum = 0, sq = 0;
      const int start = image * image_pixels * channels;
      const int end = start + image_pixels * channels;
      for (int j = start + g; j < end; j += channels) {
        for (int i = 0; i < width; i++) {
          double a = x[j+i];
          sum += a;
          sq += a*a;
        }
      }
      const double mean = sum / length;
      const float inv = 1.0 / __builtin_sqrt(sq / length - mean*mean + 1.0e-5);
      const float mu = mean;
      for (int j = start; j < end; j += channels) {
        for (int i = g; i < g+width; i++) {
          float v = (x[j+i] - mu) * inv * weight[i] + bias[i];
          x[j+i] = residual ? v + residual[j+i] : v;
        }
      }
    }
  }
}
