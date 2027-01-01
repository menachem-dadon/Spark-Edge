// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#pragma once

#include <cstdint>
#include <vector>

namespace sparkmoe {

// The mark of Spark Edge that draws itself: its three ribbons unfold one after the other, a light runs once over all of them, and
// then it stays. The shapes, colors and times are the ones of assets/branding/svg/spark-edge-boot-glyph.svg (dark) and spark-edge-boot-glyph-light-surface.svg (light).
// The window draws it itself, as the page is not there yet, and at the exact size of the screen, so it is sharp at every scale.
class startup_mark {
public:
    // When the last ribbon is in its place, and when the light has left it, in seconds.
    static constexpr double unfolded = 1.22;
    static constexpr double duration = 2.59;

    startup_mark(int size, bool dark);

    int size() const { return side; }
    // The picture after this time: side x side pixels, the top row first, each 0xAARRGGBB with its color multiplied by its alpha.
    void draw(double seconds, std::vector<uint32_t> & pixels) const;

private:
    struct pixel { float r, g, b, a; };
    using layer = std::vector<pixel>;
    using plane = std::vector<float>;   // one number for each pixel, 0 to 1

    int side;
    // The ribbons as they look when they are whole, and what uncovers them: a copy of each shape that slides over it.
    layer top, middle, bottom;
    plane top_mask, middle_mask, bottom_mask;
    // The shadow of the bottom ribbon on the middle one comes only with that ribbon.
    plane bottom_shadow;
    // How much of each pixel lies over the light: the bright edges of two ribbons, and the shadow on the middle one.
    plane top_over, middle_over, bottom_over;
};

// Draws a square picture (side x side pixels) in another size into a field of width x width pixels. Its corner can be between two
// pixels, so a picture that moves and gets smaller does both smoothly.
void draw_resized(const std::vector<uint32_t> & picture, int side, double left, double top, double size, std::vector<uint32_t> & field, int width);

// How far a movement is after this part of its time, 0 to 1: the CSS curve cubic-bezier(x1, y1, x2, y2).
double movement(double x1, double y1, double x2, double y2, double part);

}
