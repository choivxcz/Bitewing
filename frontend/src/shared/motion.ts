// One place for GSAP + Lenis. Import { gsap, ScrollTrigger, useGSAP, lenis } from here, never from the packages.
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import Lenis from "lenis";
import "lenis/dist/lenis.css";

gsap.registerPlugin(ScrollTrigger, useGSAP);

// GSAP's ticker drives Lenis so ScrollTrigger and smooth scroll share one frame loop.
// Lenis turns itself off for prefers-reduced-motion; inner scrollers (sheets, lists) keep native scrolling.
export const lenis = new Lenis({ autoRaf: false, allowNestedScroll: true });
lenis.on("scroll", ScrollTrigger.update);
gsap.ticker.add((t) => lenis.raf(t * 1000));
gsap.ticker.lagSmoothing(0);

export { gsap, ScrollTrigger, useGSAP };
