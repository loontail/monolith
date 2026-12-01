//! The pane's place in the window, from the host's physical pixels to AppKit's points: the host
//! measures from the top left of the window's content, AppKit from the bottom left unless a view
//! is flipped, and a point is `scale` pixels (the window's backing scale).

use crate::engine::{PixelHole, PixelRect};

/// A rectangle in points.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A hole in the pane, in the pane's own points (from its bottom left).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Hole {
    pub rect: Rect,
    pub radius: f64,
}

/// Where the pane goes in its container, and its holes.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Placement {
    pub frame: Rect,
    pub holes: Vec<Hole>,
}

/// The pane at `rect` without `holes`, in a container `container_height` points high whose
/// coordinates are `flipped` (from the top) or not.
pub fn placement(
    rect: PixelRect,
    holes: &[PixelHole],
    scale: f64,
    container_height: f64,
    flipped: bool,
) -> Option<Placement> {
    if !scale.is_finite() || scale <= 0.0 || !container_height.is_finite() {
        return None;
    }
    let pts = |px: i32| f64::from(px) / scale;
    let (width, height) = (pts(rect.width), pts(rect.height));
    let top = pts(rect.y);
    let y = if flipped { top } else { container_height - top - height };
    let frame = Rect { x: pts(rect.x), y, width, height };
    let holes = holes
        .iter()
        .map(|h| {
            let (w, hh) = (pts(h.rect.width), pts(h.rect.height));
            let below_top = pts(h.rect.y - rect.y);
            Hole {
                rect: Rect { x: pts(h.rect.x - rect.x), y: height - below_top - hh, width: w, height: hh },
                radius: pts(h.radius),
            }
        })
        .collect();
    Some(Placement { frame, holes })
}

/// Whether a point of the pane (its own points, from its bottom left) is in a hole: inside the
/// rectangle and not outside a rounded corner.
pub fn in_hole(holes: &[Hole], x: f64, y: f64) -> bool {
    holes.iter().any(|h| {
        let r = h.rect;
        if x < r.x || y < r.y || x >= r.x + r.width || y >= r.y + r.height {
            return false;
        }
        let radius = h.radius.min(r.width / 2.0).min(r.height / 2.0).max(0.0);
        // The nearest point of the rectangle shrunk by the radius.
        let cx = x.clamp(r.x + radius, r.x + r.width - radius);
        let cy = y.clamp(r.y + radius, r.y + r.height - radius);
        (x - cx).powi(2) + (y - cy).powi(2) <= radius * radius
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const PANE: PixelRect = PixelRect { x: 600, y: 90, width: 1200, height: 1050 };

    #[test]
    fn pixels_become_points_from_the_bottom() {
        // A Retina window 1000 points high: its content is 2000 pixels high.
        let p = placement(PANE, &[], 2.0, 1000.0, false).unwrap();
        assert_eq!(p.frame, Rect { x: 300.0, y: 1000.0 - 45.0 - 525.0, width: 600.0, height: 525.0 });
        // A flipped container counts from the top, as the host does.
        let p = placement(PANE, &[], 2.0, 1000.0, true).unwrap();
        assert_eq!(p.frame, Rect { x: 300.0, y: 45.0, width: 600.0, height: 525.0 });
        // At 1x a pixel is a point.
        let p = placement(PixelRect { x: 10, y: 20, width: 300, height: 200 }, &[], 1.0, 800.0, false).unwrap();
        assert_eq!(p.frame, Rect { x: 10.0, y: 580.0, width: 300.0, height: 200.0 });
        assert_eq!(placement(PANE, &[], 0.0, 1000.0, false), None);
        assert_eq!(placement(PANE, &[], f64::NAN, 1000.0, false), None);
    }

    #[test]
    fn holes_are_in_the_panes_own_points() {
        // A popover 100x60 points, 20 points from the pane's left and 10 from its top, at 2x.
        let hole = PixelHole { rect: PixelRect { x: 640, y: 110, width: 200, height: 120 }, radius: 16 };
        let p = placement(PANE, &[hole], 2.0, 1000.0, false).unwrap();
        assert_eq!(
            p.holes,
            [Hole { rect: Rect { x: 20.0, y: 525.0 - 10.0 - 60.0, width: 100.0, height: 60.0 }, radius: 8.0 }]
        );
        // The same in a flipped container: the pane itself is not flipped.
        assert_eq!(placement(PANE, &[hole], 2.0, 1000.0, true).unwrap().holes, p.holes);
        // One that goes past the pane's left edge.
        let over = PixelHole { rect: PixelRect { x: 580, y: 90, width: 60, height: 60 }, radius: 0 };
        let p = placement(PANE, &[over], 2.0, 1000.0, false).unwrap();
        assert_eq!(p.holes[0].rect, Rect { x: -10.0, y: 525.0 - 30.0, width: 30.0, height: 30.0 });
    }

    #[test]
    fn a_hole_takes_the_mouse_but_not_outside_its_corners() {
        let holes = [Hole { rect: Rect { x: 10.0, y: 10.0, width: 100.0, height: 50.0 }, radius: 10.0 }];
        assert!(in_hole(&holes, 60.0, 35.0));
        assert!(in_hole(&holes, 10.0, 35.0), "the left edge");
        assert!(!in_hole(&holes, 110.0, 35.0), "the right edge is the next point's");
        assert!(!in_hole(&holes, 9.9, 35.0));
        // A corner: the very corner is outside the rounding, a point inside the arc is in.
        assert!(!in_hole(&holes, 10.5, 10.5));
        assert!(in_hole(&holes, 14.0, 14.0));
        assert!(!in_hole(&[], 0.0, 0.0));
        // A radius larger than the hole is cut to it.
        let round = [Hole { rect: Rect { x: 0.0, y: 0.0, width: 20.0, height: 20.0 }, radius: 100.0 }];
        assert!(in_hole(&round, 10.0, 10.0) && !in_hole(&round, 1.0, 1.0));
    }
}
