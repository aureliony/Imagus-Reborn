"use strict";

export function startRuleDrag(
    event: MouseEvent,
    {
        container,
        setLastXY,
        getLastXY,
        onOrderChanged
    }: {
        container: HTMLElement;
        setLastXY: (xy: number[]) => void;
        getLastXY: () => number[];
        onOrderChanged: () => void;
    }
): void {
    event.stopPropagation();
    setLastXY([event.clientX, event.clientY]);
    const rawTarget = event.target as HTMLElement | null;
    let div = rawTarget?.closest("#sieve_container > div") as HTMLElement | null;
    let list: NodeListOf<HTMLElement>;
    if (
        !div ||
        !rawTarget ||
        rawTarget.isContentEditable ||
        !rawTarget.matches("[data-action='rule']") ||
        div.classList.contains("opened") ||
        event.button !== 0
    ) {
        return;
    }
    if (div.classList.contains("selected")) {
        div = container.querySelector(".selected") as HTMLElement | null;
        if (!div) return;
    }
    const dragDiv = div;
    const placeholder = document.createElement("div");
    placeholder.className = "move-target";
    event.preventDefault();

    document.onmousemove = function (ev: MouseEvent) {
        const lastXY = getLastXY();
        if (Math.abs(lastXY[0] - ev.clientX) < 4 && Math.abs(lastXY[1] - ev.clientY) < 4) {
            return;
        }
        dragDiv.style.cssText = `left: ${ev.clientX + 15}px; top: ${ev.clientY + 15}px`;
        const evTarget = ev.target as HTMLElement | null;
        if (evTarget === placeholder) return;
        const target = evTarget?.closest("#sieve_container > div:not(.opened)") || dragDiv;
        if (target) {
            container.insertBefore(
                placeholder,
                target.previousElementSibling === placeholder ? target.nextElementSibling : target
            );
        }
        if (dragDiv.classList.contains("move")) return;
        container.classList.add("moving");
        dragDiv.classList.add("move");
        list = container.querySelectorAll<HTMLElement>(
            (dragDiv.classList.contains("selected") ? ".selected, " : "") + ".move"
        );
        for (let index = 0; index < list.length; ++index) {
            if (dragDiv !== list[index]) {
                list[index].classList.add("move_multi");
                list[index].classList.remove("opened");
            }
        }
    };

    document.onmouseup = function (ev: MouseEvent) {
        const evTarget = ev.target as HTMLElement | null;
        const target = evTarget?.closest("#sieve_container > div:not(.opened)");
        if (dragDiv.classList.contains("move") && target) {
            const listSet = new Set<Element>(list);
            let ref = target.nextElementSibling;
            while (ref && listSet.has(ref)) ref = ref.nextElementSibling;
            const fragment = document.createDocumentFragment();
            for (let index = 0; index < list.length; ++index) {
                container.removeChild(list[index]);
                fragment.appendChild(list[index]);
            }
            container.insertBefore(fragment, ref);
            onOrderChanged();
        }
        container.classList.remove("moving");
        placeholder.remove();
        dragDiv.classList.remove("move");
        dragDiv.style.top = dragDiv.style.left = "";
        const multiList = container.querySelectorAll<HTMLElement>(".move_multi");
        for (let index = 0; index < multiList.length; ++index) {
            multiList[index].classList.remove("move_multi");
        }
        document.onmouseup = document.onmousemove = null;
    };
}
