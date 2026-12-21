import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RichDescription } from "./RichDescription";

describe("RichDescription", () => {
  it("renders markdown headings without spaces, clean links, rules, images and YouTube cards", () => {
    const sample = [
      "####Troubleshooting and community",
      "- [Facebook Group](https://www.facebook.com/groups/3DBenchy)",
      "Visit [3DBenchy.com](http://3DBenchy.com) for details.",
      "Please [post them here as makes]\n(https://www.thingiverse.com/thing:763622/add_instance)!",
      "---",
      "![Photo](https://example.com/benchy.jpg)",
      "https://youtu.be/_epwuDI9FBI",
      '<a href="https://example.com/docs">Print Docs</a>',
    ].join("\n\n");

    const { container } = render(<RichDescription text={sample} thingId={42} />);

    // Heading rendered cleanly without ####.
    const heading = screen.getByRole("heading", { name: "Troubleshooting and community" });
    expect(heading).toBeInTheDocument();

    // Markdown links render clean anchors with no raw brackets/parentheses.
    const fb = screen.getByRole("link", { name: "Facebook Group" });
    expect(fb).toHaveAttribute("href", "https://www.facebook.com/groups/3DBenchy");
    expect(container.textContent).not.toContain("[Facebook Group]");
    expect(container.textContent).not.toContain("](https://www.facebook.com");

    const site = screen.getByRole("link", { name: "3DBenchy.com" });
    expect(site).toHaveAttribute("href", "http://3DBenchy.com");

    const wrapped = screen.getByRole("link", { name: "post them here as makes" });
    expect(wrapped).toHaveAttribute("href", "https://www.thingiverse.com/thing:763622/add_instance");

    // Horizontal rule.
    expect(container.querySelector("hr")).not.toBeNull();

    // Embedded image.
    const img = screen.getByRole("img", { name: "Photo" });
    expect(img).toHaveAttribute("src", "https://example.com/benchy.jpg");

    // YouTube video card.
    const ytLinks = screen.getAllByRole("link").filter((el) => el.getAttribute("href") === "https://youtu.be/_epwuDI9FBI");
    expect(ytLinks.length).toBeGreaterThanOrEqual(1);
    expect(ytLinks[0]).toHaveTextContent("YouTube");

    // HTML anchor converted safely.
    const docs = screen.getByRole("link", { name: "Print Docs" });
    expect(docs).toHaveAttribute("href", "https://example.com/docs");
  });
});
