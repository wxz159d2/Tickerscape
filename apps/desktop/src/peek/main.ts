import { mount } from "svelte";
import "../styles/tokens.css";
import PeekCard from "./PeekCard.svelte";

mount(PeekCard, { target: document.getElementById("app")! });
