// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "startup-mark.h"

#include <algorithm>
#include <cmath>
#include <initializer_list>

namespace sparkmoe {
namespace {

constexpr double pi = 3.14159265358979323846;
// The drawing is 512 units wide, and the mark in it is a little larger than its own numbers.
constexpr double units = 512;
constexpr double zoom = 1.24;

struct point { double x, y; };
using path = std::vector<point>;
using plane = std::vector<float>;

// A quarter turn or less with this radius, from the last point of the line to `to`. right: it turns to the right on the screen.
void arc(path & line, double radius, point to, bool right) {
    const point from = line.back();
    const double dx = (to.x - from.x) / 2;
    const double dy = (to.y - from.y) / 2;
    const double half = std::hypot(dx, dy);
    const double rise = std::sqrt(std::max(0.0, radius * radius - half * half)) * (right ? 1 : -1);
    const point center{from.x + dx - dy / half * rise, from.y + dy + dx / half * rise};
    const double start = std::atan2(from.y - center.y, from.x - center.x);
    double turn = std::atan2(to.y - center.y, to.x - center.x) - start;
    if (right && turn < 0) turn += 2 * pi;
    if (!right && turn > 0) turn -= 2 * pi;
    const int steps = std::max(2, static_cast<int>(std::ceil(std::abs(turn) * 16)));
    for (int step = 1; step < steps; ++step) {
        const double angle = start + turn * step / steps;
        line.push_back({center.x + radius * std::cos(angle), center.y + radius * std::sin(angle)});
    }
    line.push_back(to);
}

path top_shape() {
    path line{{331.75, 92.23}};
    arc(line, 32, {356.25, 151.36}, true);
    line.push_back({141.83, 240.17});
    arc(line, 20, {138, 228.40}, true);
    line.push_back({138, 185.85});
    arc(line, 20, {150.35, 167.37}, true);
    return line;
}

path middle_shape() {
    path line{{154.35, 176.49}, {361.65, 265.13}};
    arc(line, 20, {374, 283.60}, true);
    line.push_back({357.65, 335.51});
    line.push_back({150.35, 246.87});
    arc(line, 20, {138, 228.40}, true);
    return line;
}

path bottom_shape() {
    path line{{180.25, 419.77}};
    arc(line, 32, {155.75, 360.64}, true);
    line.push_back({370.17, 271.83});
    arc(line, 20, {374, 283.60}, true);
    line.push_back({374, 326.15});
    arc(line, 20, {361.65, 344.63}, true);
    return line;
}

// Where the light catches the edge of a ribbon.
path top_edge() {
    path line{{138, 185.85}};
    arc(line, 20, {150.35, 167.37}, true);
    line.push_back({331.75, 92.23});
    arc(line, 32, {356.25, 151.36}, true);
    return line;
}

path bottom_edge() {
    path line{{370.17, 271.83}, {155.75, 360.64}};
    arc(line, 32, {180.25, 419.77}, false);
    return line;
}

struct box { double left, top, right, bottom; };

box bounds(const path & line) {
    box all{line[0].x, line[0].y, line[0].x, line[0].y};
    for (const point & at : line) {
        all = {std::min(all.left, at.x), std::min(all.top, at.y), std::max(all.right, at.x), std::max(all.bottom, at.y)};
    }
    return all;
}

struct stop { double at; unsigned color; double alpha; };
struct tint { double r, g, b, a; };

tint color_at(const std::vector<stop> & stops, double at) {
    const auto mix = [](const stop & one, const stop & two, double part) {
        const auto channel = [&](int shift) { return ((one.color >> shift & 255) * (1 - part) + (two.color >> shift & 255) * part) / 255; };
        return tint{channel(16), channel(8), channel(0), one.alpha * (1 - part) + two.alpha * part};
    };
    if (at <= stops.front().at) return mix(stops.front(), stops.front(), 0);
    for (size_t index = 1; index < stops.size(); ++index) {
        if (at <= stops[index].at) return mix(stops[index - 1], stops[index], (at - stops[index - 1].at) / (stops[index].at - stops[index - 1].at));
    }
    return mix(stops.back(), stops.back(), 0);
}

// A gradient over a box. Its two ends are parts of that box, as in SVG.
struct gradient {
    box area;
    point from, to;
    std::vector<stop> stops;

    tint operator()(point at) const {
        const double x = (at.x - area.left) / (area.right - area.left) - from.x;
        const double y = (at.y - area.top) / (area.bottom - area.top) - from.y;
        const double dx = to.x - from.x;
        const double dy = to.y - from.y;
        return color_at(stops, (x * dx + y * dy) / (dx * dx + dy * dy));
    }
};

// The grid of pixels that the mark is drawn on.
struct canvas {
    int side;
    double scale;   // pixels in one unit of the mark

    explicit canvas(int size) : side(size), scale(size / units * zoom) {}

    point to_pixels(point at) const { return {side / 2.0 + (at.x - units / 2) * scale, side / 2.0 + (at.y - units / 2) * scale}; }
    point center_of(int x, int y) const { return {units / 2 + (x + 0.5 - side / 2.0) / scale, units / 2 + (y + 0.5 - side / 2.0) / scale}; }

    // How much of each pixel a shape covers. Each side of the shape adds the exact area to its right, so the edges are smooth.
    plane cover(const path & line, point moved = {0, 0}) const {
        std::vector<double> sums(static_cast<size_t>(side) * (side + 2), 0);
        for (size_t index = 0; index < line.size(); ++index) {
            const point & start = line[index];
            const point & end = line[(index + 1) % line.size()];
            point a = to_pixels({start.x + moved.x, start.y + moved.y});
            point b = to_pixels({end.x + moved.x, end.y + moved.y});
            if (a.y == b.y) continue;
            const double sign = a.y < b.y ? 1 : -1;
            if (sign < 0) std::swap(a, b);
            const double slope = (b.x - a.x) / (b.y - a.y);
            for (int row = std::max(0, static_cast<int>(std::floor(a.y))); row < side && row < b.y; ++row) {
                const double upper = std::max(a.y, static_cast<double>(row));
                const double lower = std::min(b.y, static_cast<double>(row + 1));
                if (lower <= upper) continue;
                const double one = std::clamp(a.x + (upper - a.y) * slope, 0.0, static_cast<double>(side));
                const double two = std::clamp(a.x + (lower - a.y) * slope, 0.0, static_cast<double>(side));
                add_side(&sums[static_cast<size_t>(row) * (side + 2)], std::min(one, two), std::max(one, two), sign * (lower - upper));
            }
        }
        plane result(static_cast<size_t>(side) * side);
        for (int row = 0; row < side; ++row) {
            double sum = 0;
            for (int column = 0; column < side; ++column) {
                sum += sums[static_cast<size_t>(row) * (side + 2) + column];
                result[static_cast<size_t>(row) * side + column] = static_cast<float>(std::clamp(std::abs(sum), 0.0, 1.0));
            }
        }
        return result;
    }

    // A part of a side inside one row: `height` of it, from `left` to `right`. sums holds the change from each pixel to the next.
    static void add_side(double * sums, double left, double right, double height) {
        const int first = static_cast<int>(left);
        const int last = static_cast<int>(std::ceil(right));
        if (last <= first + 1) {
            const double middle = (left + right) / 2 - first;
            sums[first] += height * (1 - middle);
            sums[first + 1] += height * middle;
            return;
        }
        double before = 0;
        double before_change = 0;
        for (int column = first; column < last; ++column) {
            // The area to the right of the side in this pixel.
            const double from = std::max(left, static_cast<double>(column));
            const double to = std::min(right, static_cast<double>(column + 1));
            const double part = height * (to - from) / (right - left);
            const double area = before_change + part * (1 - ((from + to) / 2 - column));
            sums[column] += area - before;
            before = area;
            before_change += part;
        }
        sums[last] += height - before;
    }

    // How much of each pixel a line of this width covers, where `area` is.
    plane stroke(const path & line, double width, const plane & area) const {
        plane result(static_cast<size_t>(side) * side);
        for (int y = 0; y < side; ++y) {
            for (int x = 0; x < side; ++x) {
                if (area[static_cast<size_t>(y) * side + x] <= 0) continue;
                const point at = center_of(x, y);
                double nearest = 1e18;
                for (size_t index = 1; index < line.size(); ++index) {
                    const point & a = line[index - 1];
                    const point & b = line[index];
                    const double dx = b.x - a.x;
                    const double dy = b.y - a.y;
                    const double part = std::clamp(((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy), 0.0, 1.0);
                    const double wide = at.x - a.x - part * dx;
                    const double high = at.y - a.y - part * dy;
                    nearest = std::min(nearest, wide * wide + high * high);
                }
                // A line thinner than a pixel covers only its width of it.
                const double wide = width * scale;
                result[static_cast<size_t>(y) * side + x] = static_cast<float>(std::clamp(wide / 2 - std::sqrt(nearest) * scale + 0.5, 0.0, std::min(1.0, wide)));
            }
        }
        return result;
    }

    plane blur(const plane & source, double deviation) const {
        const double sigma = deviation * scale;
        const int reach = std::max(1, static_cast<int>(std::ceil(sigma * 3)));
        std::vector<double> weights(reach + 1);
        double total = 0;
        for (int step = 0; step <= reach; ++step) {
            weights[step] = std::exp(-step * step / (2 * sigma * sigma));
            total += step ? 2 * weights[step] : weights[step];
        }
        const auto pass = [&](const plane & from, int along, int across) {
            plane result(from.size());
            for (int line = 0; line < side; ++line) {
                for (int at = 0; at < side; ++at) {
                    double sum = 0;
                    for (int step = -reach; step <= reach; ++step) {
                        if (at + step < 0 || at + step >= side) continue;
                        sum += weights[std::abs(step)] * from[static_cast<size_t>(line) * across + static_cast<size_t>(at + step) * along];
                    }
                    result[static_cast<size_t>(line) * across + static_cast<size_t>(at) * along] = static_cast<float>(sum / total);
                }
            }
            return result;
        };
        return pass(pass(source, 1, side), side, 1);
    }
};

// The light that runs over a ribbon: a round spot, white in its middle, that fades toward its edge.
struct spot {
    point center;
    double radius;
    std::vector<stop> stops;
};
const spot top_spot{{256, 166}, 88, {{0, 0xFFFFFF, 0.86}, {0.48, 0xBAE6FD, 0.34}, {1, 0x38BDF8, 0}}};
const spot middle_spot{{256, 256}, 94, {{0, 0xFFFFFF, 0.86}, {0.48, 0xBAE6FD, 0.34}, {1, 0x38BDF8, 0}}};
const spot bottom_spot{{256, 346}, 88, {{0, 0xFFFFFF, 0.84}, {0.48, 0xE9D5FF, 0.34}, {1, 0xA78BFA, 0}}};

// The three lights start and end together, and each waits for its turn inside that time.
constexpr double light_start = 1.24;
constexpr double light_time = 1.35;

struct key { double at, value; };

// Between two keys the value moves by the curve of the drawing.
double value_at(std::initializer_list<key> keys, double part) {
    const key * before = keys.begin();
    for (const key & next : keys) {
        if (part < next.at) return before->value + (next.value - before->value) * movement(0.4, 0, 0.2, 1, (part - before->at) / (next.at - before->at));
        before = &next;
    }
    return before->value;
}

struct light {
    const spot * shape;
    point center;
    double strength;

    bool on() const { return strength > 0; }
    tint at(point where) const {
        const double far = std::hypot(where.x - center.x, where.y - center.y) / shape->radius;
        if (far >= 1) return {0, 0, 0, 0};
        tint value = color_at(shape->stops, far);
        value.a *= strength;
        return value;
    }
};

light light_at(const spot & shape, std::initializer_list<key> across, std::initializer_list<key> down, std::initializer_list<key> strength, double part) {
    if (part <= 0 || part >= 1) return {&shape, shape.center, 0};
    return {&shape, {shape.center.x + value_at(across, part), shape.center.y + value_at(down, part)}, value_at(strength, part)};
}

float sample(const plane & source, int side, double x, double y) {
    const int left = static_cast<int>(std::floor(x));
    const int up = static_cast<int>(std::floor(y));
    const auto at = [&](int column, int row) { return column < 0 || row < 0 || column >= side || row >= side ? 0.0f : source[static_cast<size_t>(row) * side + column]; };
    const float right = static_cast<float>(x - left);
    const float down = static_cast<float>(y - up);
    return (at(left, up) * (1 - right) + at(left + 1, up) * right) * (1 - down) + (at(left, up + 1) * (1 - right) + at(left + 1, up + 1) * right) * down;
}

}

double movement(double x1, double y1, double x2, double y2, double part) {
    part = std::clamp(part, 0.0, 1.0);
    const auto at = [](double one, double two, double t) { return ((1 - 3 * two + 3 * one) * t + (3 * two - 6 * one)) * t * t + 3 * one * t; };
    double low = 0;
    double high = 1;
    for (int step = 0; step < 30; ++step) {
        const double middle = (low + high) / 2;
        if (at(x1, x2, middle) < part) low = middle;
        else high = middle;
    }
    return at(y1, y2, (low + high) / 2);
}

void draw_resized(const std::vector<uint32_t> & picture, int side, double left, double top, double size, std::vector<uint32_t> & field, int width) {
    field.assign(static_cast<size_t>(width) * width, 0);
    if (size <= 0) return;
    // The pixels of the picture that one pixel of the field covers, along one side. A picture that grows mixes its two nearest.
    struct part { int first; std::vector<float> weights; };
    const double step = side / size;
    const double reach = std::max(1.0, step);
    const auto parts = [&](double start) {
        std::vector<part> all(width);
        for (int at = 0; at < width; ++at) {
            const double middle = (at + 0.5 - start) * step;
            const double from = middle - reach / 2;
            const double to = middle + reach / 2;
            part & own = all[at];
            own.first = std::max(0, static_cast<int>(std::floor(from)));
            for (int pixel = own.first; pixel < side && pixel < to; ++pixel) {
                own.weights.push_back(static_cast<float>(std::max(0.0, std::min(to, pixel + 1.0) - std::max(from, static_cast<double>(pixel))) / reach));
            }
        }
        return all;
    };
    const auto across = parts(left);
    const auto down = parts(top);
    std::vector<float> rows(static_cast<size_t>(side) * width * 4, 0);
    for (int y = 0; y < side; ++y) {
        for (int x = 0; x < width; ++x) {
            float * sum = &rows[(static_cast<size_t>(y) * width + x) * 4];
            for (size_t index = 0; index < across[x].weights.size(); ++index) {
                const uint32_t pixel = picture[static_cast<size_t>(y) * side + across[x].first + index];
                for (int channel = 0; channel < 4; ++channel) sum[channel] += across[x].weights[index] * (pixel >> channel * 8 & 255);
            }
        }
    }
    for (int y = 0; y < width; ++y) {
        for (int x = 0; x < width; ++x) {
            float sum[4] = {};
            for (size_t index = 0; index < down[y].weights.size(); ++index) {
                const float * from = &rows[((down[y].first + index) * width + x) * 4];
                for (int channel = 0; channel < 4; ++channel) sum[channel] += down[y].weights[index] * from[channel];
            }
            const uint32_t alpha = std::min(255u, static_cast<uint32_t>(std::lround(sum[3])));
            uint32_t pixel = alpha << 24;
            for (int channel = 0; channel < 3; ++channel) pixel |= std::min(alpha, static_cast<uint32_t>(std::lround(sum[channel]))) << channel * 8;
            field[static_cast<size_t>(y) * width + x] = pixel;
        }
    }
}

startup_mark::startup_mark(int size, bool dark) : side(std::max(1, size)) {
    const canvas grid(side);
    const path top_line = top_shape();
    const path middle_line = middle_shape();
    const path bottom_line = bottom_shape();
    const plane top_cover = grid.cover(top_line);
    const plane middle_cover = grid.cover(middle_line);
    const plane bottom_cover = grid.cover(bottom_line);

    // Puts a color over a ribbon where `cover` and the ribbon itself are.
    const auto over = [&](layer & target, const plane & clip, const plane * cover, const auto & color) {
        for (int y = 0; y < side; ++y) {
            for (int x = 0; x < side; ++x) {
                const size_t index = static_cast<size_t>(y) * side + x;
                if (clip[index] <= 0 || (cover && (*cover)[index] <= 0)) continue;
                const tint value = color(grid.center_of(x, y));
                const float alpha = static_cast<float>(value.a) * clip[index] * (cover ? (*cover)[index] : 1);
                pixel & under = target[index];
                under = {static_cast<float>(value.r) * alpha + under.r * (1 - alpha), static_cast<float>(value.g) * alpha + under.g * (1 - alpha),
                    static_cast<float>(value.b) * alpha + under.b * (1 - alpha), alpha + under.a * (1 - alpha)};
            }
        }
    };

    // The stripe of light that crosses the top and the middle ribbon.
    const box stripe_box{120, -120, 216, 640};
    const double turn = 32 * pi / 180;
    const auto turned = [](point at, double angle) {
        const double x = at.x - 256;
        const double y = at.y - 256;
        return point{256 + x * std::cos(angle) - y * std::sin(angle), 256 + x * std::sin(angle) + y * std::cos(angle)};
    };
    const plane stripe_cover = grid.cover({turned({stripe_box.left, stripe_box.top}, turn), turned({stripe_box.right, stripe_box.top}, turn),
        turned({stripe_box.right, stripe_box.bottom}, turn), turned({stripe_box.left, stripe_box.bottom}, turn)});
    const gradient stripe_colors{stripe_box, {0, 0}, {1, 1}, dark
        ? std::vector<stop>{{0, 0xFFFFFF, 0}, {0.45, 0xFFFFFF, 0.52}, {0.56, 0xE0F7FF, 0.44}, {1, 0xFFFFFF, 0}}
        : std::vector<stop>{{0, 0xE0F7FF, 0}, {0.45, 0xE0F7FF, 0.44}, {0.56, 0xBAE6FD, 0.34}, {1, 0xFFFFFF, 0}}};
    const auto stripe = [&](point at) { return stripe_colors(turned(at, -turn)); };

    // A shadow is soft far from the ribbon and sharper near it.
    const auto shadow = [&](const path & line, double sign) {
        const plane soft = grid.blur(grid.cover(line, {8 * sign, 13 * sign}), 8.5);
        const plane near = grid.blur(grid.cover(line, {2 * sign, 4 * sign}), 3.2);
        plane both(soft.size());
        for (size_t index = 0; index < both.size(); ++index) both[index] = 1 - (1 - 0.56f * soft[index]) * (1 - 0.44f * near[index]);
        return both;
    };
    const auto shade = [](point) { return tint{2 / 255.0, 6 / 255.0, 23 / 255.0, 1}; };

    middle.assign(static_cast<size_t>(side) * side, pixel{});
    over(middle, middle_cover, nullptr, gradient{bounds(middle_line), {0.04, 0.22}, {0.96, 0.78}, {{0, 0x0284C7, 1}, {0.34, 0x2563EB, 1}, {0.68, 0x6D28D9, 1}, {1, 0x5B21B6, 1}}});
    const std::vector<stop> glow{{0, 0x93C5FD, 0.34}, {0.55, 0x818CF8, 0.16}, {1, 0x818CF8, 0}};
    over(middle, middle_cover, nullptr, [&](point at) { return color_at(glow, std::hypot(at.x - 256, at.y - 256) / (0.44 * units)); });
    over(middle, middle_cover, &stripe_cover, stripe);
    const plane top_shadow = shadow(top_line, 1);
    over(middle, middle_cover, &top_shadow, shade);
    middle_over = top_shadow;
    for (size_t index = 0; index < middle_over.size(); ++index) middle_over[index] *= middle_cover[index];
    bottom_shadow = shadow(bottom_line, -1);
    for (size_t index = 0; index < bottom_shadow.size(); ++index) bottom_shadow[index] *= middle_cover[index];

    const auto edge = [&](const path & line, double strong, double weak) {
        return gradient{bounds(line), {0.45, 0}, {0.55, 1}, {{0, 0xFFFFFF, strong}, {0.22, 0xFFFFFF, weak}, {1, 0xFFFFFF, 0}}};
    };
    // How much of each pixel the bright edge takes.
    const auto edge_over = [&](const plane & cover, const plane & line, const gradient & color) {
        plane result(cover.size());
        for (int y = 0; y < side; ++y) {
            for (int x = 0; x < side; ++x) {
                const size_t index = static_cast<size_t>(y) * side + x;
                if (cover[index] > 0 && line[index] > 0) result[index] = static_cast<float>(color(grid.center_of(x, y)).a) * cover[index] * line[index];
            }
        }
        return result;
    };
    top.assign(static_cast<size_t>(side) * side, pixel{});
    over(top, top_cover, nullptr, gradient{bounds(top_line), {0.94, 0.06}, {0.06, 0.94}, dark
        ? std::vector<stop>{{0, 0xC4F1FE, 1}, {0.30, 0x38BDF8, 1}, {0.76, 0x0EA5E9, 1}, {1, 0x0284C7, 1}}
        : std::vector<stop>{{0, 0x7DD3FC, 1}, {0.30, 0x0EA5E9, 1}, {0.76, 0x0284C7, 1}, {1, 0x0369A1, 1}}});
    over(top, top_cover, &stripe_cover, stripe);
    const plane top_light = grid.stroke(top_edge(), 2.6, top_cover);
    const gradient top_shine = edge(top_edge(), dark ? 0.62 : 0.68, 0.12);
    over(top, top_cover, &top_light, top_shine);
    top_over = edge_over(top_cover, top_light, top_shine);

    bottom.assign(static_cast<size_t>(side) * side, pixel{});
    over(bottom, bottom_cover, nullptr, gradient{bounds(bottom_line), {0.06, 0.94}, {0.94, 0.06}, dark
        ? std::vector<stop>{{0, 0xDDD6FE, 1}, {0.34, 0xA78BFA, 1}, {0.76, 0x8B5CF6, 1}, {1, 0x6D28D9, 1}}
        : std::vector<stop>{{0, 0xB79FF8, 1}, {0.34, 0x8B5CF6, 1}, {0.76, 0x7C3AED, 1}, {1, 0x5B21B6, 1}}});
    const plane bottom_light = grid.stroke(bottom_edge(), 2.4, bottom_cover);
    const gradient bottom_shine = edge(bottom_edge(), dark ? 0.44 : 0.48, 0.10);
    over(bottom, bottom_cover, &bottom_light, bottom_shine);
    bottom_over = edge_over(bottom_cover, bottom_light, bottom_shine);

    // The ribbon has its smooth edge already. A copy with the same edge over it would make it thinner.
    const auto mask = [](plane cover) {
        for (float & part : cover) part = std::min(1.0f, 2 * part);
        return cover;
    };
    top_mask = mask(top_cover);
    middle_mask = mask(middle_cover);
    bottom_mask = mask(bottom_cover);
}

void startup_mark::draw(double seconds, std::vector<uint32_t> & pixels) const {
    pixels.assign(static_cast<size_t>(side) * side, 0);
    const double scale = side / units * zoom;
    // How far the copy that uncovers a ribbon still is from it. The top and the bottom one come from the right, the middle one from the left.
    const double top_left = 1 - movement(0.32, 0, 0.22, 1, (seconds - 0.06) / 0.40);
    const double middle_left = 1 - movement(0.28, 0, 0.24, 1, (seconds - 0.42) / 0.40);
    const double bottom_left = 1 - movement(0.22, 0.06, 0.16, 1, (seconds - 0.78) / 0.44);
    const float shadow = static_cast<float>(movement(0, 0, 0.58, 1, (seconds - 0.79) / 0.24));
    const double lit = (seconds - light_start) / light_time;
    const light top_light = light_at(top_spot, {{0, 155}, {0.38, -115}, {0.46, -160}}, {{0, -64}, {0.38, 48}, {0.46, 66}}, {{0, 0}, {0.12, 0.78}, {0.38, 0.58}, {0.46, 0}}, lit);
    const light middle_light = light_at(middle_spot, {{0, -165}, {0.28, -165}, {0.68, 140}, {0.76, 185}}, {{0, -68}, {0.28, -68}, {0.68, 58}, {0.76, 76}}, {{0, 0}, {0.28, 0}, {0.42, 0.88}, {0.68, 0.78}, {0.76, 0}}, lit);
    const light bottom_light = light_at(bottom_spot, {{0, 155}, {0.56, 155}, {0.94, -130}, {1, -175}}, {{0, -64}, {0.56, -64}, {0.94, 54}, {1, 72}}, {{0, 0}, {0.56, 0}, {0.70, 0.80}, {0.94, 0.38}, {1, 0}}, lit);
    const canvas grid(side);
    // The ribbon with the light on it. What lies over the light, a bright edge or a shadow, stays over it, and the shape of the ribbon
    // stays as it is.
    const auto shine = [&](const pixel & own, const light & spot, float over, const tint & color, int x, int y) {
        if (!spot.on()) return own;
        const tint value = spot.at(grid.center_of(x, y));
        const float part = static_cast<float>(value.a);
        if (part <= 0) return own;
        const auto mix = [&](float under, double lies, double bright) { return under * (1 - part) + static_cast<float>(lies) * over * part + static_cast<float>(bright) * part * std::max(0.0f, own.a - over); };
        return pixel{mix(own.r, color.r, value.r), mix(own.g, color.g, value.g), mix(own.b, color.b, value.b), own.a};
    };
    const tint white{1, 1, 1, 1};
    const tint shade{2 / 255.0, 6 / 255.0, 23 / 255.0, 1};
    const double across = 248 * scale;
    const double down = -102.7 * scale;
    const auto uncovered = [&](const plane & mask, double from, double left, int x, int y) {
        return left <= 0 ? 1.0f : sample(mask, side, x - from * across * left, y - down * left);
    };
    for (int y = 0; y < side; ++y) {
        for (int x = 0; x < side; ++x) {
            const size_t index = static_cast<size_t>(y) * side + x;
            pixel sum{};
            if (middle[index].a > 0) {
                const pixel own = shine(middle[index], middle_light, middle_over[index], shade, x, y);
                const float shown = uncovered(middle_mask, -1, middle_left, x, y);
                const float dim = bottom_shadow[index] * shadow;
                sum = {(own.r * (1 - dim) + 2 / 255.0f * dim) * shown, (own.g * (1 - dim) + 6 / 255.0f * dim) * shown,
                    (own.b * (1 - dim) + 23 / 255.0f * dim) * shown, (own.a * (1 - dim) + dim) * shown};
            }
            const auto add = [&](const pixel & own, float shown) {
                const float rest = 1 - own.a * shown;
                sum = {own.r * shown + sum.r * rest, own.g * shown + sum.g * rest, own.b * shown + sum.b * rest, own.a * shown + sum.a * rest};
            };
            if (top[index].a > 0) add(shine(top[index], top_light, top_over[index], white, x, y), uncovered(top_mask, 1, top_left, x, y));
            if (bottom[index].a > 0) add(shine(bottom[index], bottom_light, bottom_over[index], white, x, y), uncovered(bottom_mask, 1, bottom_left, x, y));
            if (sum.a <= 0) continue;
            const uint32_t alpha = static_cast<uint32_t>(std::lround(std::min(sum.a, 1.0f) * 255));
            const auto part = [&](float value) { return std::min(alpha, static_cast<uint32_t>(std::lround(std::max(value, 0.0f) * 255))); };
            pixels[index] = alpha << 24 | part(sum.r) << 16 | part(sum.g) << 8 | part(sum.b);
        }
    }
}

}
