// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "../startup-mark.h"
#include <cmath>
#include <cstdlib>
#include <iostream>

using sparkmoe::startup_mark;
using picture = std::vector<uint32_t>;

static void check(bool condition, const char * message) {
    if (!condition) { std::cerr << "FAILED: " << message << '\n'; std::exit(1); }
}

static picture draw(const startup_mark & mark, double seconds) {
    picture pixels;
    mark.draw(seconds, pixels);
    return pixels;
}

static int alpha(uint32_t pixel) { return static_cast<int>(pixel >> 24); }

// The pixel at a point of the brand drawing, which is 512 units wide.
static uint32_t at(const picture & pixels, int size, double x, double y) {
    const double scale = 1.24 * size / 512;
    return pixels[static_cast<size_t>(size / 2.0 + (y - 256) * scale) * size + static_cast<size_t>(size / 2.0 + (x - 256) * scale)];
}

static bool near_color(uint32_t pixel, int red, int green, int blue) {
    const auto close = [&](int shift, int wanted) { return std::abs(static_cast<int>(pixel >> shift & 255) - wanted) <= 12; };
    return alpha(pixel) == 255 && close(16, red) && close(8, green) && close(0, blue);
}

static double sum(const picture & pixels) {
    double all = 0;
    for (const uint32_t pixel : pixels) all += alpha(pixel) / 255.0;
    return all;
}

static void test_order() {
    const int size = 140;
    const startup_mark mark(size, true);
    check(mark.size() == size, "the mark has the size that was asked for");
    check(sum(draw(mark, 0)) == 0, "nothing shows at the start");
    check(sum(draw(mark, -1)) == 0, "nothing shows before the start");
    const auto first = draw(mark, 0.40);
    check(alpha(at(first, size, 256, 170)) == 255, "the top ribbon is the first");
    check(alpha(at(first, size, 340, 300)) == 0 && alpha(at(first, size, 200, 380)) == 0, "the other ribbons are not there yet");
    const auto second = draw(mark, 0.76);
    check(alpha(at(second, size, 256, 256)) == 255 && alpha(at(second, size, 200, 380)) == 0, "the middle ribbon is the second");
    const auto third = draw(mark, startup_mark::duration);
    check(alpha(at(third, size, 200, 380)) == 255, "the bottom ribbon is the last");
    double before = 0;
    for (double seconds = 0; seconds < 1.3; seconds += 0.02) {
        const double now = sum(draw(mark, seconds));
        check(now >= before - 0.5, "the mark only grows");
        before = now;
    }
    check(draw(mark, startup_mark::duration) == draw(mark, 60), "the whole mark stays as it is");
}

static void test_picture() {
    for (const bool dark : {false, true}) {
        for (const int size : {1, 33, 112, 168, 280}) {
            const startup_mark mark(size, dark);
            const auto pixels = draw(mark, 5);
            check(pixels.size() == static_cast<size_t>(size) * size, "one number for each pixel");
            for (const uint32_t pixel : pixels) {
                check((pixel >> 16 & 255) <= pixel >> 24 && (pixel >> 8 & 255) <= pixel >> 24 && (pixel & 255) <= pixel >> 24, "the colors are multiplied by the transparency");
            }
            if (size < 100) continue;
            check(alpha(pixels[0]) == 0 && alpha(pixels[pixels.size() - 1]) == 0, "the mark has no frame");
            // The part of the square that the three ribbons take in the brand drawing.
            check(std::abs(sum(pixels) / size / size - 0.2466) < 0.01, "the mark keeps its shape at every size");
        }
    }
}

// Colors of the brand drawing, as Edge draws it.
static void test_colors() {
    const int size = 280;
    const auto dark = draw(startup_mark(size, true), 5);
    const auto light = draw(startup_mark(size, false), 5);
    check(near_color(at(dark, size, 330, 130), 106, 208, 250), "the top ribbon of the dark mark");
    check(near_color(at(dark, size, 300, 270), 114, 76, 218), "the middle ribbon of the dark mark");
    check(near_color(at(dark, size, 180, 385), 193, 175, 252), "the bottom ribbon of the dark mark");
    check(near_color(at(light, size, 330, 130), 54, 182, 240), "the top ribbon of the light mark");
    check(near_color(at(light, size, 300, 270), 114, 76, 218), "the middle ribbon of the light mark");
    check(near_color(at(light, size, 180, 385), 160, 124, 247), "the bottom ribbon of the light mark");
}

int main() {
    test_order();
    test_picture();
    test_colors();
    std::cout << "startup mark tests passed\n";
}
