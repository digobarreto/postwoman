import { expect, it } from "vitest";
import { HTTP_METHODS, methodClass } from "./method";

it("mapeia os métodos HTTP padrão para as classes de cor esperadas", () => {
  expect(HTTP_METHODS).toEqual(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
  expect(methodClass("GET")).toBe("method-get");
  expect(methodClass("POST")).toBe("method-post");
  expect(methodClass("PUT")).toBe("method-put");
  expect(methodClass("PATCH")).toBe("method-patch");
  expect(methodClass("DELETE")).toBe("method-delete");
  expect(methodClass("HEAD")).toBe("method-head");
  expect(methodClass("OPTIONS")).toBe("method-options");
});

it("normaliza espaços e maiúsculas/minúsculas e usa fallback para métodos customizados", () => {
  expect(methodClass(" post ")).toBe("method-post");
  expect(methodClass("delete")).toBe("method-delete");
  expect(methodClass("PURGE")).toBe("method-other");
  expect(methodClass("")).toBe("method-other");
});
